/**
 * [INPUT]: depends on D1 binding DB, R2 binding R2, and static assets binding ASSETS.
 * [OUTPUT]: provides the Worker fetch handler and /gpx/:file R2 streaming route.
 * [POS]: the single runtime entry; it routes site assets, D1 APIs, and public R2 GPX downloads.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

/**
 * MyWorld —— 单 Worker：静态站点 + /api 读模型 + 轨迹几何现算。
 *
 * 数据真源是 D1：
 *   flights / rail / rail_voided —— 行程记录
 *   tracks                       —— 轨迹元数据与统计
 *   track_raw                    —— **原始轨迹点**（唯一的几何真源）
 *
 * 渲染用的抽稀 paths 与海拔剖面**既不落库也不在边缘算**：
 *   - 落库 = 存第二份几何，raw 能 100% 复原它，没必要；
 *   - 边缘算 = Workers 免费档每次调用只有 10 ms CPU，最长那条轨迹
 *     （14162 点）的抽稀+剖面要约 30 ms，必然被掐死。
 * 所以 /api/tracks/:id/raw 只把原始点原样发给前端，抽稀与剖面在浏览器算
 * （同一份算法源码，见 tools/build-browser-geo.mjs）。精度与体积论证见 src/raw.js。
 *
 * 零依赖：不引 Hono，路由就这几个，手写更清楚。
 */

const round = (v, d = 2) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
};

/**
 * 带 ETag 的 JSON 响应：SW 走 stale-while-revalidate 后，后台再验证靠它拿 304，
 * 省掉每次回访重复传 30~40 KB 列表。SHA-1 取前 16 hex 做指纹，CPU 亚毫秒。
 */
async function jsonWithEtag(request, data, ttl = 300) {
  const body = JSON.stringify(data);
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(body));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const etag = `"${hex.slice(0, 16)}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { etag, 'cache-control': `public, max-age=${ttl}` },
    });
  }
  return new Response(body, {
    headers: { ...JSON_HEADERS, 'cache-control': `public, max-age=${ttl}`, etag },
  });
}


/* ------------------------------------------------------------------ */
/* 大事记（PRD 04）：公开读 + ADMIN_TOKEN 写                            */
/* ------------------------------------------------------------------ */

const CHRON_CATS = ['life', 'travel', 'work', 'milestone', 'other'];
const CHRON_DATE_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const padDate = (s) => (s.length === 4 ? s + '-01-01' : s.length === 7 ? s + '-01' : s);
/** 格式之外再查月/日真实范围，拒绝 2026-13 / 2026-02-30 这类伪日期。 */
function validChronDate(s) {
  if (!CHRON_DATE_RE.test(s)) return false;
  const p = s.split('-');
  if (p[1] && (+p[1] < 1 || +p[1] > 12)) return false;
  if (p[2]) {
    const dim = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+p[1] - 1];
    if (+p[2] < 1 || +p[2] > dim) return false;
  }
  return true;
}
const jsonPrivate = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, 'cache-control': 'private, no-store' } });

/** 校验规则见 PRD 04 §4.2；返回中文错误串或 null。 */
function validateChronicle(b) {
  if (!b || typeof b !== 'object') return '请求体必须是对象';
  if (!/^[a-z0-9-]{1,80}$/.test(b.id || '')) return 'id 只允许小写字母/数字/连字符，1–80 字符';
  if (!validChronDate(b.occurredAt || '')) return 'occurredAt 必须为合法的 YYYY / YYYY-MM / YYYY-MM-DD';
  if (b.occurredTo != null && b.occurredTo !== '') {
    if (!validChronDate(b.occurredTo)) return 'occurredTo 必须为合法的 YYYY / YYYY-MM / YYYY-MM-DD';
    if (padDate(b.occurredTo) < padDate(b.occurredAt)) return 'occurredTo 早于 occurredAt';
  }
  const title = String(b.title || '');
  if (title.length < 1 || title.length > 120) return 'title 需 1–120 字';
  if (b.body != null && (typeof b.body !== 'string' || b.body.length > 20000)) return 'body 需为字符串且 ≤20000 字';
  if (!CHRON_CATS.includes(b.category)) return 'category 不在白名单';
  if (!Number.isInteger(b.importance) || b.importance < 1 || b.importance > 3) return 'importance 需为 1–3 整数';
  const links = b.links || [];
  if (!Array.isArray(links) || links.length > 32) return 'links 需为数组且 ≤32 条';
  for (const l of links) {
    if (!['flight', 'rail', 'track'].includes(l.type)) return 'links.type 不在白名单';
    if (!l.id || typeof l.id !== 'string') return 'links.id 需为非空字符串';
  }
  return null;
}

async function entityIndex(env) {
  const [f, r, t] = await Promise.all([
    env.DB.prepare('SELECT id, flight_no, from_raw, to_raw, date FROM flights').all(),
    env.DB.prepare('SELECT id, train, from_station, to_station, date FROM rail').all(),
    env.DB.prepare('SELECT id, name, date FROM tracks').all(),
  ]);
  const idx = { flight: {}, rail: {}, track: {} };
  for (const x of f.results) idx.flight[String(x.id)] = { name: `${x.flight_no} ${x.from_raw} → ${x.to_raw}`, date: x.date };
  for (const x of r.results) idx.rail[String(x.id)] = { name: `${x.train} ${x.from_station} → ${x.to_station}`, date: x.date };
  for (const x of t.results) idx.track[x.id] = { name: x.name, date: x.date };
  return idx;
}

function shapeChronicle(x, links, idx) {
  return {
    id: x.id, occurredAt: x.occurred_at, occurredTo: x.occurred_to, title: x.title, body: x.body,
    category: x.category, importance: x.importance, place: x.place, source: x.source,
    links: links.filter((l) => l.chronicle_id === x.id).map((l) => {
      const e = (idx[l.entity_type] || {})[l.entity_id] || {};
      return { type: l.entity_type, id: l.entity_id, note: l.note, name: e.name || l.entity_id, date: e.date || null };
    }),
    createdAt: x.created_at, updatedAt: x.updated_at,
  };
}

async function chroniclePublic(request, env, path) {
  if (path === '/api/chronicles') {
    const { results } = await env.DB.prepare('SELECT * FROM chronicles WHERE is_hidden=0 ORDER BY occurred_at DESC, id DESC').all();
    const ids = results.map((x) => x.id);
    const links = ids.length
      ? (await env.DB.prepare(`SELECT * FROM chronicle_links WHERE chronicle_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results
      : [];
    const idx = await entityIndex(env);
    return jsonWithEtag(request, results.map((x) => shapeChronicle(x, links, idx)));
  }
  const m = path.match(/^\/api\/chronicles\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const x = await env.DB.prepare('SELECT * FROM chronicles WHERE id=? AND is_hidden=0').bind(id).first();
    if (!x) return jsonPrivate({ ok: false, error: 'not found' }, 404);
    const links = (await env.DB.prepare('SELECT * FROM chronicle_links WHERE chronicle_id=?').bind(id).all()).results;
    const idx = await entityIndex(env);
    return jsonWithEtag(request, shapeChronicle(x, links, idx));
  }
  return null;
}

async function chronicleAdmin(request, env, path) {
  const m = path.match(/^\/api\/admin\/chronicles(?:\/([^/]+))?$/);
  if (!m) return null;
  const id = m[1] ? decodeURIComponent(m[1]) : null;
  const now = new Date().toISOString();

  if (request.method === 'DELETE' && id) {
    const r = await env.DB.prepare('UPDATE chronicles SET is_hidden=1, updated_at=? WHERE id=?').bind(now, id).run();
    if (!r.meta.changes) return jsonPrivate({ ok: false, error: 'not found' }, 404);
    return jsonPrivate({ ok: true, id, hidden: true });
  }
  if (request.method !== 'POST' && request.method !== 'PUT') return jsonPrivate({ ok: false, error: 'method not allowed' }, 405);

  let b;
  try { b = await request.json(); } catch { return jsonPrivate({ ok: false, error: 'invalid JSON' }, 400); }
  const err = validateChronicle(b);
  if (err) return jsonPrivate({ ok: false, error: err }, 400);
  if (request.method === 'PUT' && b.id !== id) return jsonPrivate({ ok: false, error: 'body.id 与路径 id 不一致' }, 400);

  const idx = await entityIndex(env);
  for (const l of b.links || []) {
    if (!(idx[l.type] || {})[l.id]) return jsonPrivate({ ok: false, error: `关联实体不存在：${l.type}/${l.id}` }, 400);
  }
  const links = b.links || [];
  const linkStmts = links.map((l) =>
    env.DB.prepare('INSERT INTO chronicle_links (chronicle_id, entity_type, entity_id, note, created_at) VALUES (?,?,?,?,?)')
      .bind(b.id, l.type, l.id, l.note || '', now));

  if (request.method === 'POST') {
    if (await env.DB.prepare('SELECT id FROM chronicles WHERE id=?').bind(b.id).first())
      return jsonPrivate({ ok: false, error: 'id 已存在' }, 409);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO chronicles (id,occurred_at,occurred_to,title,body,category,importance,place,source,is_hidden,owner_id,created_at,updated_at)
                      VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?,?)`)
        .bind(b.id, b.occurredAt, b.occurredTo || null, b.title, b.body || '', b.category, b.importance, b.place || null, b.source || null, now, now),
      ...linkStmts,
    ]);
    return jsonPrivate({ ok: true, id: b.id }, 201);
  }
  if (!(await env.DB.prepare('SELECT id FROM chronicles WHERE id=?').bind(id).first()))
    return jsonPrivate({ ok: false, error: 'not found' }, 404);
  await env.DB.batch([
    env.DB.prepare(`UPDATE chronicles SET occurred_at=?,occurred_to=?,title=?,body=?,category=?,importance=?,place=?,source=?,updated_at=? WHERE id=?`)
      .bind(b.occurredAt, b.occurredTo || null, b.title, b.body || '', b.category, b.importance, b.place || null, b.source || null, now, id),
    env.DB.prepare('DELETE FROM chronicle_links WHERE chronicle_id=?').bind(id),
    ...linkStmts,
  ]);
  return jsonPrivate({ ok: true, id });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // H3：per-route OG。hash 路由爬虫不可见，用 ?r=<route> query 由 Worker 注入 meta。
    if ((path === '/' || path === '/index.html') && url.searchParams.has('r')) {
      const r = url.searchParams.get('r') || '/';
      const OG = {
        '/': ['MyWorld · 行程记录', '个人行程记录：航班、铁路与徒步轨迹。'],
        '/flights': ['航班记录 · MyWorld', '2015–2026 年航班记录与航迹图。'],
        '/rail': ['铁路行程 · MyWorld', '铁路行程、换乘归并与线路图。'],
        '/tracks': ['徒步足迹 · MyWorld', '徒步 / 越野轨迹与海拔剖面。'],
        '/chronicles': ['大事记 · MyWorld', '人生与旅行的关键节点时间线。'],
        '/cities': ['游历城市 · MyWorld', '航班 + 铁路 + 徒步三源合并的城市到访明细。'],
      };
      const m = r.match(/^\/year\/(\d{4})$/);
      const pair = m ? [`${m[1]} 年度报告 · MyWorld`, `${m[1]} 年行程年度汇总与分享明信片。`] : (OG[r] || OG['/']);
      const asset = await env.ASSETS.fetch(request);
      let html = await asset.text();
      html = html
        .replace(/<title>[^<]*<\/title>/, `<title>${pair[0]}</title>`)
        .replace(/property="og:title" content="[^"]*"/, `property="og:title" content="${pair[0]}"`)
        .replace(/property="og:description" content="[^"]*"/, `property="og:description" content="${pair[1]}"`)
        .replace(/name="description" content="[^"]*"/, `name="description" content="${pair[1]}"`)
        .replace(/rel="canonical" href="[^"]*"/, `rel="canonical" href="${url.origin}/?r=${encodeURIComponent(r)}"`);
      const h = new Headers(asset.headers);
      h.delete('etag'); h.delete('content-length');
      h.set('cache-control', 'public, max-age=300');
      return new Response(html, { status: 200, headers: h });
    }

    const json = (data, ttl = 300, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...JSON_HEADERS, 'cache-control': `public, max-age=${ttl}` },
      });

    if (path === '/api') {
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>MyWorld API</title>' +
          '<body style="font-family:-apple-system,PingFang SC,sans-serif;background:#0c1220;color:#eef2f9;padding:40px">' +
          '<h1>MyWorld API</h1><p>站点与接口同域；数据真源是 Cloudflare D1 <code>myworld</code>。</p><ul>' +
          '<li><a style="color:#5aa2ff" href="/api/health">/api/health</a></li>' +
          '<li><a style="color:#5aa2ff" href="/api/flights">/api/flights</a>（航班，含 note 备注）</li>' +
          '<li><a style="color:#5aa2ff" href="/api/rail">/api/rail</a> · <a style="color:#5aa2ff" href="/api/rail-voided">/api/rail-voided</a>（铁路 / 未成行）</li>' +
          '<li><a style="color:#5aa2ff" href="/api/tracks">/api/tracks</a>（轨迹元数据 + 统计；条数见 <a style="color:#5aa2ff" href="/api/health">/api/health</a>，不在此页硬编码）</li>' +
          '<li>/api/tracks/:id/raw —— 原始点（gzip+base64），前端解码后本地抽稀/算剖面</li></ul>' +
          '<p style="color:#667089">静态站点由同一个 Worker 的 Assets 提供。</p>',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    }

    /* ---------------- 管理写接口 ---------------- */
    if (path.startsWith('/api/admin/')) {
      // 没配 ADMIN_TOKEN 时一律拒绝：宁可管理接口不可用，也不能裸奔。
      // 本地调试把 token 写进 .dev.vars（已 gitignore）。
      if (!env.ADMIN_TOKEN || request.headers.get('x-admin-token') !== env.ADMIN_TOKEN) {
        return json({ ok: false, error: 'unauthorized' }, 0, 401);
      }
      // 统计重算留在构建期（node tools/build-tracks.mjs 改 MANIFEST 阈值后重灌），
      // 不在边缘做：免费档 10 ms CPU 扛不住万点级轨迹的全量重算。
      // 大事记写接口（PRD 04）；其余 /admin 路由仍留给后续上传功能。
      const ca = await chronicleAdmin(request, env, path);
      if (ca) return ca;
      return json({ ok: false, error: 'unknown admin route' }, 0, 404);
    }

    if (request.method !== 'GET') {
      return new Response('method not allowed', { status: 405 });
    }

    try {
      const gpxMatch = path.match(/^\/gpx\/([a-z0-9-]+\.gpx)$/i);
      if (gpxMatch) return r2Gpx(decodeURIComponent(gpxMatch[1]), request, env);

      const cp = await chroniclePublic(request, env, path);
      if (cp) return cp;

      if (path === '/api/health') {
        const [f, r, t, raw] = await Promise.all([
          env.DB.prepare('SELECT COUNT(*) n FROM flights').first(),
          env.DB.prepare('SELECT COUNT(*) n FROM rail').first(),
          env.DB.prepare('SELECT COUNT(*) n FROM tracks').first(),
          env.DB.prepare('SELECT COUNT(DISTINCT id) n, SUM(points) p FROM track_raw').first(),
        ]);
        return json({ ok: true, flights: f.n, rail: r.n, tracks: t.n, trackRaw: raw.n, trackRawPoints: raw.p });
      }

      if (path === '/api/flights') {
        const { results } = await env.DB.prepare(
          'SELECT id,date,airline,flight_no,from_raw,to_raw,aircraft,reg,std,sta,ata,cabin,seat,price,delay,note FROM flights ORDER BY id',
        ).all();
        return jsonWithEtag(
          request,
          results.map((x) => [
            x.id, x.date, x.airline, x.flight_no, x.from_raw, x.to_raw, x.aircraft, x.reg,
            x.std, x.sta, x.ata, x.cabin, x.seat, x.price, x.delay, x.note || '',
          ]),
        );
      }

      if (path === '/api/rail') {
        // dep_time / arr_time 由 006 migration 加入。线上若先上了代码、还没跑
        // migration，这条查询会报「no such column」——退回旧列而不是 500，
        // 否则整个铁路页会被一条 DDL 拖空。
        let results;
        try {
          ({ results } = await env.DB.prepare(
            'SELECT id,date,train,from_station,to_station,seat,note,dep_time,arr_time FROM rail ORDER BY id',
          ).all());
        } catch (e) {
          ({ results } = await env.DB.prepare(
            'SELECT id,date,train,from_station,to_station,seat,note FROM rail ORDER BY id',
          ).all());
        }
        return jsonWithEtag(
          request,
          results.map((x) => [
            x.id, x.date, x.train, x.from_station, x.to_station, x.seat, x.note,
            x.dep_time ?? null, x.arr_time ?? null,
          ]),
        );
      }

      if (path === '/api/rail-voided') {
        const { results } = await env.DB.prepare(
          'SELECT train,from_station,to_station,date,reason FROM rail_voided ORDER BY id',
        ).all();
        return jsonWithEtag(
          request,
          results.map((x) => [x.train, x.from_station, x.to_station, x.date, x.reason]),
        );
      }

      if (path === '/api/tracks') {
        // 显式列名，不要 SELECT *：几何一旦混进这张表，每次列表请求都会白拖几百 KB
        const { results } = await env.DB.prepare(
          `SELECT id,name,date,region,kind,color,start_time,end_time,
                  distance_km,ascent_m,descent_m,min_ele,max_ele,duration_sec,
                  moving_time_sec,moving_dist_km,moving_speed_kmh,rest_time_sec,
                  raw_points,shown_points,segments,gpx_key,tolerance_m,ele_threshold_m,
                  center_lat,center_lng,center_zoom
             FROM tracks ORDER BY date`,
        ).all();
        return jsonWithEtag(
          request,
          results.map((x) => ({
            id: x.id, name: x.name, date: x.date, region: x.region, kind: x.kind, color: x.color,
            startTime: x.start_time, endTime: x.end_time,
            stats: {
              distanceKm: x.distance_km, ascentM: x.ascent_m, descentM: x.descent_m,
              minEle: x.min_ele, maxEle: x.max_ele, durationSec: x.duration_sec,
              movingTimeSec: x.moving_time_sec, movingDistanceKm: x.moving_dist_km,
              movingSpeedKmh: x.moving_speed_kmh, restTimeSec: x.rest_time_sec,
              rawPoints: x.raw_points, shownPoints: x.shown_points, segments: x.segments,
              gpx: x.gpx_key, toleranceM: x.tolerance_m, eleThresholdM: x.ele_threshold_m,
            },
            center: { lat: x.center_lat, lng: x.center_lng, zoom: x.center_zoom },
          })),
        );
      }

      const gm = path.match(/^\/api\/tracks\/([^/]+)\/raw$/);
      if (gm) return trackRaw(decodeURIComponent(gm[1]), request, env);

      // run_worker_first 后静态资源由 Worker 转交 Assets（含 index.html）
      return env.ASSETS.fetch(request);
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) }, 0, 500);
    }
  },
};

/* ------------------------------------------------------------------ */
/* R2 GPX 下发：myworld-gpx/gpx/<id>.gpx -> /gpx/<id>.gpx                */
/* ------------------------------------------------------------------ */

/**
 * 只开放 public 前缀。source/ 前缀保存原始 GPX，但不路由。
 * ETag 使用 R2 的 httpEtag；对象不变时浏览器拿 304。
 */
async function r2Gpx(key, request, env) {
  if (!env.R2) return new Response('R2 binding is not configured', { status: 503 });
  const object = await env.R2.get(`gpx/${key}`);
  if (!object) return new Response('not found', { status: 404 });

  const etag = object.httpEtag || `"${object.etag}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag } });
  }

  const headers = new Headers({
    'content-type': 'application/gpx+xml; charset=utf-8',
    'content-length': String(object.size),
    'cache-control': 'public, max-age=31536000, immutable',
    'content-disposition': `attachment; filename="${key}"`,
    etag,
  });
  return new Response(object.body, { headers });
}

/* ------------------------------------------------------------------ */
/* 原始点下发：D1 -> 前端（浏览器里解码 + 抽稀 + 算剖面）               */
/* ------------------------------------------------------------------ */

/**
 * 把 track_raw 原样发给前端。Worker 在这条路径上几乎不花 CPU：
 * 一次索引查询 + 一次主查询 + 拼 JSON，14162 点那条也只有 70 KB base64。
 *
 * ETag 由各段 sha1 拼成：重灌某条轨迹后指纹自动变化，浏览器与 CDN 的
 * 旧缓存自然失效；没变则 304，连 70 KB 都不用传。
 */
async function trackRaw(id, request, env) {
  const meta = await env.DB.prepare('SELECT tolerance_m FROM tracks WHERE id = ?').bind(id).first();
  if (!meta) return new Response('not found', { status: 404 });

  const { results } = await env.DB
    .prepare('SELECT part, points, gzip_b64, sha1 FROM track_raw WHERE id = ? ORDER BY part')
    .bind(id)
    .all();
  if (!results.length) {
    return new Response(JSON.stringify({ error: 'track_raw 里没有这条轨迹的原始点' }), {
      status: 409,
      headers: JSON_HEADERS,
    });
  }

  const etag = `"${id}-${results.map((r) => r.sha1 || r.part).join('.')}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag, 'cache-control': 'public, max-age=86400' } });
  }

  return new Response(JSON.stringify({ id, toleranceM: meta.tolerance_m, parts: results }), {
    headers: {
      ...JSON_HEADERS,
      // 内容只由 track_raw 决定，而它在 ETag 里，所以可以放心 immutable。
      'cache-control': 'public, max-age=31536000, immutable',
      etag,
    },
  });
}
