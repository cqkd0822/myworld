/**
 * 应用主逻辑 —— 路由 + 四个视图的渲染。
 *
 * 没有框架，也不需要：数据从 /api/* 拉原始行（D1 为真源），视图用模板
 * 字符串拼出来，所有统计都在浏览器现算。
 *
 * 路由用 hash（#/flights 这种）。选 hash 而不是 history API，是因为
 * GitHub Pages 这类静态托管没有服务端重写，history 路由一刷新就 404。
 */

(function () {
  const M = window.MYWORLD || {};

  /**
   * 这个站点会被直接用 file:// 双击打开，所以任何一种「脚本没加载成功」
   * 都会让页面停在「正在加载…」而用户完全不知道为什么。
   * 这里先检查数据层是否就绪，不成就把原因画在页面上。
   */
  const U = M.util;
  if (!U || !M.site) {
    const el = document.getElementById('boot');
    if (el) {
      el.innerHTML =
        '<div style="max-width:400px;margin:0 auto">' +
        '<b style="color:#e5484d">页面没能启动</b>' +
        '<div style="margin-top:8px;font-size:13px">行程数据脚本没有加载完成。</div>' +
        '<div style="margin-top:10px;font-size:12px;color:#98a2b3">' +
        '数据真源是 D1（/api/*），请通过 <code>npx wrangler dev</code> 或' +
        '<code>node _preview/serve.mjs</code> 访问，不要直接双击 index.html。' +
        '</div></div>';
    }
    return;
  }

  const esc = U.escapeHtml;

  /* ------------------------------------------------------------------ */
  /* 数据准备                                                            */
  /* ------------------------------------------------------------------ */

  // 数据真源在 D1（/api/*），启动时异步拉取；形状与旧明文数组同构，
  // 视图层因此完全不用改。拉不到时保持空数组并在页面上提示。
  let flights = [];
  let rails = [];
  let voided = [];
  let tracks = [];
  let chronicles = [];
  /** 'ok' | 'stale'(SW 缓存或断网回落) | 'failed'(拉取失败且无缓存) */
  let dataState = 'ok';
  let lastFetchAt = 0;
  let overview = null;
  let flightYears = [];
  let railYears = [];
  let airlineNames = [];

  function initDatas() {
    flights = U.buildFlights();
    rails = U.buildRail();
    voided = U.buildVoided();
    // 轨迹按日期倒序（新的在前），与航班/铁路口径一致。
    // D1 返回顺序不保证录入批次，这里统一排一次；列表视图再按年份分组。
    tracks = (M.tracks || [])
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    chronicles = (M.chronicles || []).slice();
    overview = U.computeOverview(flights, rails, tracks);
    flightYears = [...overview.flightsByYear.keys()].sort((a, b) => b - a);
    railYears = [...overview.railsByYear.keys()].sort((a, b) => b - a);
    airlineNames = overview.airlines.map((a) => a[0]);
  }

  /**
   * F8：stats.js / routemap.js 按需注入。两者 gzip 共 18.4 KB，但只在
   * 统计/航迹图/概览城市图里用；只看列表的用户首屏不必付这笔钱。
   * 版本号从 app.js 自己的 ?v= 上读，保证与 bump-cache 同步。
   */
  const assetV = (() => {
    const el = document.querySelector('script[src*="assets/js/app.js"]');
    const m = el && el.src.match(/[?&]v=([a-f0-9]+)/);
    return m ? m[1] : '';
  })();
  const modLoading = {};
  const modFailed = {};

  // M1：模块依赖链。routemap 依赖 map；轨迹详情依赖 geo+raw+map（在 render 里显式确保）。
  const MOD_DEPS = { routemap: ['map'] };

  function ensureMod(name) {
    if (window.MYWORLD && window.MYWORLD[name]) return Promise.resolve();
    if (!modLoading[name]) {
      modLoading[name] = (async () => {
        for (const d of MOD_DEPS[name] || []) await ensureMod(d);
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = `assets/js/${name}.js${assetV ? `?v=${assetV}` : ''}`;
          s.onload = () => res();
          s.onerror = () => rej(new Error(`${name}.js 加载失败`));
          document.head.appendChild(s);
        });
      })();
    }
    return modLoading[name];
  }

  /** 同域 API；4 秒超时，workers.dev 被掐的网络上也不会拖死首屏 */
  async function loadRemote() {
    if (location.protocol === 'file:') return false;
    const opt =
      typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? { signal: AbortSignal.timeout(4000) }
        : {};
    try {
      const [f, r, v, t, c] = await Promise.all([
        fetch('/api/flights', opt),
        fetch('/api/rail', opt),
        fetch('/api/rail-voided', opt),
        fetch('/api/tracks', opt),
        // 大事记是后加接口：旧缓存/未迁移环境可能 404，不能拖垮整站加载
        fetch('/api/chronicles', opt).catch(() => null),
      ]);
      if (!f.ok || !r.ok || !v.ok || !t.ok) return false;
      M.flights = await f.json();
      M.rail = await r.json();
      M.railVoided = await v.json();
      M.tracks = await t.json();
      M.chronicles = c && c.ok ? await c.json() : [];
      dataState = 'ok';
      lastFetchAt = Date.now();
      return true;
    } catch (e) {
      dataState = 'failed';
      return false;
    }
  }

  /**
   * 顶部状态横幅：把「加载失败」和「正在看缓存」从「没有数据」里区分出来。
   * 老行为是失败时静默渲染空列表 + 「这个筛选条件下没有记录」，
   * 公司网掐 workers.dev 时用户会以为数据没了。
   */
  function setNetBar() {
    let el = document.getElementById('netbar');
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const msg =
      dataState === 'failed'
        ? ['netbar--bad', '行程数据加载失败（网络或接口异常），当前显示为空。', '重试']
        : offline
          ? ['netbar--warn', '网络已断开，正在显示上次缓存的数据。', '刷新']
          : dataState === 'stale'
            ? ['netbar--warn', '正在显示离线缓存的数据，可能不是最新。', '刷新']
            : null;
    if (!msg) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'netbar';
      document.body.insertBefore(el, document.querySelector('main'));
      el.addEventListener('click', async (e) => {
        if (!e.target.closest('[data-retry]')) return;
        el.querySelector('[data-retry]').disabled = true;
        const ok = await loadRemote();
        if (ok) {
          initDatas();
          dataState = 'ok';
          setNetBar();
          render('keep');
        } else {
          el.querySelector('[data-retry]').disabled = false;
        }
      });
    }
    el.className = 'netbar ' + msg[0];
    el.setAttribute('role', dataState === 'failed' ? 'alert' : 'status');
    el.innerHTML = `<span>${msg[1]}</span><button class="netbar__btn" type="button" data-retry>${msg[2]}</button>`;
  }

  /**
   * 轨迹几何按需取：Worker 只发原始点（track_raw），抽稀与海拔剖面在浏览器算。
   *
   * 为什么不在边缘算：Workers 免费档每次调用只有 10 ms CPU，而最长那条轨迹
   * （五台山逆朝 14162 点）抽稀+剖面要约 30 ms，放边缘必然被掐死；放前端
   * 一次几十毫秒，比加载腾讯地图 GL 便宜一个量级，而且换抽稀容差不用回服务端。
   * 算法与 Node 构建是同一份源码（src/geo.mjs），见 tools/build-browser-geo.mjs。
   */
  async function ensureGeometry(t) {
    if (!t) return false;
    if (t.paths) return true;
    try {
      let g = null;
      try {
        const res = await fetch(`/api/tracks/${encodeURIComponent(t.id)}/raw`);
        if (res.ok) g = await res.json();
      } catch (_) { /* 离线走 pack */ }
      if (!g && offlinePack && offlinePack.raw && offlinePack.raw[t.id]) {
        g = { parts: offlinePack.raw[t.id], toleranceM: t.stats.toleranceM };
      }
      if (!g) return false;
      t._rawParts = g.parts; // 留给付下载：原始点编码是无损的，下载时按原精度重建
      const segments = await M.raw.unpackParts(g.parts, { needTime: true });
      t._segs = segments; // 分段配速用（含时间戳）
      const tol = g.toleranceM || 5;
      t.paths = M.geo.toMapPaths(M.geo.simplifySegments(segments, tol), 5);
      t.profile = M.geo
        .elevationProfile(M.geo.smoothElevation(segments, 9), 200)
        .map(([d, ele]) => [Math.round(d * 1000) / 1000, Math.round(ele * 10) / 10]);
      t.waypoints = [];
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 视图状态。切标签/筛选只改这个对象，然后整体重渲染。 */
  const state = {
    flightYear: 'all',
    flightAirline: 'all',
    railYear: 'all',
    flightQuery: '',
    railQuery: '',
    trackQuery: '',
    trackKind: 'all',
    cityQuery: '',
    chronQuery: '',
    chronCat: 'all',
    distMode: 'line',
    // 「统计 | 列表 | 航迹图」三种视图。默认停在统计——打开一个 tab
    // 先看到成果，再往下翻明细。切到别的 tab 再回来，状态不会被打回原形。
    flightView: 'stats',
    railView: 'stats',
    trackView: 'stats',
  };

  /* ------------------------------------------------------------------ */
  /* 图标                                                                */
  /* ------------------------------------------------------------------ */

  const icon = {
    plane:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 13.4 3 11l18-7-7 18-2.4-7.6z"/></svg>',
    planeSmall:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M21 4 3 11l7.6 2.4L21 4zM10.6 13.4 13 21l8-17-10.4 13.4z"/></svg>',
    arrow:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
    chevron:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    back:
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
    download:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 20h16"/></svg>',
    pin:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s7-5.8 7-11a7 7 0 1 0-14 0c0 5.2 7 11 7 11z"/><circle cx="12" cy="11" r="2.4"/></svg>',
    expand:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    shrink:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
  };

  /** kind → [列表标签, tag 样式]。race 是完赛的比赛——全是越野跑，直接标越野跑 */
  const KIND_TAG = {
    race: ['越野跑', 'tag--ok'],
    hike: ['徒步', 'tag--ok'],
    run: ['越野跑', 'tag--ok'],
    course: ['赛事路线', 'tag--neutral'],
  };

  // 键名必须和 TABS 里的 key 一致，否则 tabbar 上会渲染出 "undefined"
  const tabIcon = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.5 12 4l8.5 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-4.5V14h-5v6.5H5A1.5 1.5 0 0 1 3.5 19z"/></svg>',
    flights:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 13.4 3 11l18-7-7 18-2.4-7.6z"/><path d="M10.6 13.4 9 20l3.4-4.2"/></svg>',
    rail:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 9.5h14M9 20l-2 1.5M15 20l2 1.5M9.5 13h.01M14.5 13h.01"/></svg>',
    tracks:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19c2.5 0 2.5-6 5-6s2.5 6 5 6 3-4 5-6"/><circle cx="4" cy="19" r="1.6"/><circle cx="19" cy="13" r="1.6"/></svg>',
    chronicles:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h12V21l-6-4-6 4z"/><path d="M9 8h6M9 11.5h4"/></svg>',
  };

  /* ------------------------------------------------------------------ */
  /* 小块渲染函数                                                        */
  /* ------------------------------------------------------------------ */

  function flightCard(f) {
    const fromPort = [f.from.airport, f.from.terminal].filter(Boolean).join(' ');
    const toPort = [f.to.airport, f.to.terminal].filter(Boolean).join(' ');
    const tag = U.delayTag(f);

    const depTime = f.std ? f.std.text : '--:--';
    // 跨日的到达时间要显式标出来，否则「00:43」会被误读成当天夜里
    const arrBase = f.ata || f.sta;
    const arrTime = arrBase ? arrBase.text : '--:--';
    const arrSup = arrBase && arrBase.dayOffset ? '<sup>+1</sup>' : '';

    const dur = f.blockMin ? U.formatDuration(f.blockMin) : '';
    const kmVal = state.distMode === 'est' ? U.estFlightKm(f.distanceKm) : f.distanceKm;
    const km = kmVal ? `${U.formatNumber(kmVal)} km${state.distMode === 'est' ? '（估算）' : ''}` : '';

    const meta = [];
    if (dur) meta.push(dur);
    if (km) meta.push(km);
    meta.push(esc(f.aircraft));
    if (f.cabin) meta.push(esc(f.cabin) + (f.seat && f.seat !== '--' ? ` · ${esc(f.seat)}` : ''));
    const priceSpan =
      f.price != null
        ? `<span class="price">¥${U.formatNumber(f.price)}</span>`
        : '<span class="price price--unknown">票价未记录</span>';

    const notes = [f.from.note, f.to.note].filter(Boolean);
    if (f.reg && /存疑/.test(f.reg)) notes.push(`注册号 ${f.reg}`);
    // 用户给这段行程加的备注（D1 flights.note）
    if (f.note) notes.push(f.note);

    // 2026-10 手机重设计：准点 tag 上移到首行右侧；中间只留航线细线，
    // 历时/里程下移到 meta 行——390px 宽下两端城市+机场才放得开。
    return `<article class="flight">
  <div class="flight__top">
    <span class="flight__date">${f.date ? `${f.date.text} ${f.date.weekday}` : f.dateRaw}</span>
    <span class="flight__no">${esc(f.flightNo)}</span>
    <span class="flight__airline">${esc(f.airline)}</span>
    <span class="tag ${tag.cls}">${tag.text}</span>
  </div>
  <div class="flight__body">
    <div class="endpoint">
      <div class="endpoint__time">${depTime}</div>
      <div class="endpoint__place"><b>${esc(f.from.city)}</b><span>${esc(fromPort || '—')}</span></div>
    </div>
    <div class="route">
      <div class="route__line"><span class="route__dash"></span><span class="route__plane">${
        icon.planeSmall
      }</span></div>
    </div>
    <div class="endpoint endpoint--to">
      <div class="endpoint__time">${arrTime}${arrSup}</div>
      <div class="endpoint__place"><b>${esc(f.to.city)}</b><span>${esc(toPort || '—')}</span></div>
    </div>
  </div>
  <div class="flight__bottom">
    <div class="flight__meta">${meta.map(esc0).join('<i class="dot"></i>')}</div>
    ${priceSpan}
  </div>
  ${
    notes.length
      ? `<div class="flight__note">${notes.map(esc).join(' · ')}</div>`
      : ''
  }
</article>`;
  }

  /** meta 里已经带了 HTML（price 那个 span），只对纯文本项转义 */
  function esc0(s) {
    return /^</.test(s) ? s : esc(s);
  }

  /** 站名去尾缀「站」，只用于行程摘要那种一字千金的场合 */
  function shortStation(s) {
    return esc(String(s || '').replace(/站$/, ''));
  }

  /**
   * 多段合一的行程卡。
   *
   * 一次出行里可能有 2~3 段车，单段卡一张一张列出来，同一趟旅程会被
   * 拆成三张卡，看不出「这是从汉口到杭州西的一次行程」。
   * 这里把段压成竖向时间轴，段间插一行换乘说明。
   */
  function tripCard(t) {
    const badge =
      t.transfers > 0 ? `${t.legs.length} 段 · 换乘 ${t.transfers} 次` : `${t.legs.length} 段 · 同车`;

    const rows = [];
    t.legs.forEach((r, i) => {
      const cls = r.kind.cls || 'rail__no--g';
      const meta = [r.seat && r.seat !== '—' ? r.seat : '', r.note].filter(Boolean).join(' · ');
      const times =
        r.dep || r.arr
          ? `<div class="trip__times">
        <span>${r.dep ? r.dep.text : '--:--'}</span>
        <i></i>
        <span>${r.arr ? r.arr.text + (r.arr.dayOffset ? '<sup>+1</sup>' : '') : '--:--'}</span>
      </div>`
          : '';

      rows.push(`<li class="trip__leg">
      <div class="rail__no ${cls === 'rail__no--g' ? '' : cls}">${esc(r.train)}</div>
      <div class="trip__leg-main">
        <div class="trip__stops"><span>${esc(r.from)}</span><i>${icon.arrow}</i><span>${esc(r.to)}</span></div>
        ${meta ? `<div class="trip__leg-meta">${esc(meta)}</div>` : ''}
      </div>
      ${times}
    </li>`);

      const link = t.links[i];
      if (!link) return;
      const where = link.sameTrain
        ? '同车续程 · 分段购票'
        : link.sameStation
          ? `${esc(r.to)} 同站换乘`
          : `${esc(r.to)} → ${esc(t.legs[i + 1].from)} 换站`;
      const wait = link.sameTrain ? '' : link.precise ? `等 ${link.gap} 分` : '时刻未记录';
      rows.push(`<li class="trip__link">
      <span class="trip__link-text">${where}</span>
      ${wait ? `<span class="trip__link-wait${link.precise ? '' : ' trip__link-wait--na'}">${wait}</span>` : ''}
    </li>`);
    });

    return `<article class="rail rail--trip">
  <div class="trip__head">
    <span class="trip__date">${t.date ? `${t.date.text} ${t.date.weekday}` : t.dateRaw}</span>
    <span class="trip__badge">${badge}</span>
  </div>
  <div class="trip__summary">${shortStation(t.fromStation)}<i>${icon.arrow}</i>${shortStation(t.toStation)}</div>
  <ol class="trip__legs">${rows.join('')}</ol>
</article>`;
  }

  function railCard(r) {
    const cls = r.kind.cls || 'rail__no--g';

    // 2026-10 手机重设计：备注（含票价/时刻/改签说明）改为一行脚注。
    // 老设计把备注按逗号拆成 tag 芯片，长备注（如改签说明带票价时刻）
    // 在 390px 下会碎成三四行芯片，反而难读。
    return `<article class="rail">
  <div class="rail__badge">
    <div class="rail__no ${cls === 'rail__no--g' ? '' : cls}">${esc(r.train)}</div>
    <div class="rail__kind">${r.kind.label}</div>
  </div>
  <div class="rail__main">
    <div class="rail__route">
      <span class="rail__station">${esc(r.from)}</span>
      <span class="rail__arrow">${icon.arrow}</span>
      <span class="rail__station">${esc(r.to)}</span>
      <span class="rail__date">${r.date ? `${r.date.text} ${r.date.weekday}` : r.dateRaw}</span>
    </div>
    <div class="rail__meta"><span>${esc(r.seat)}</span></div>
    ${r.note ? `<div class="rail__note">${esc(r.note)}</div>` : ''}
  </div>
</article>`;
  }

  /** R3 骨架屏：块高 132/88 均为 4 的倍数，替换老的「正在加载…」纯文字 */
  function skel(n = 3) {
    return `<div class="skelwrap" aria-busy="true">${Array.from({ length: n }, (_, i) =>
      `<div class="skel${i === n - 1 ? ' skel--short' : ''}"></div>`,
    ).join('')}</div>`;
  }

  /** 按年份分组渲染一串卡片。unit 是年份头上的计数单位（航班/铁路「段」，轨迹「条」） */
  function grouped(items, renderCard, getDate, unit = '段') {
    const byYear = new Map();
    for (const it of items) {
      const d = getDate(it);
      const y = d ? d.year : '未知';
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y).push(it);
    }

    const years = [...byYear.keys()].sort((a, b) => (a === '未知' ? 1 : b === '未知' ? -1 : b - a));

    return years
      .map(
        (y) => `<section>
  <div class="year-head">
    <span>${y} 年</span>
    <span class="year-head__rule"></span>
    <span class="year-head__count">${byYear.get(y).length} ${unit}</span>
  </div>
  <div class="group">${byYear.get(y).map(renderCard).join('')}</div>
</section>`,
      )
      .join('');
  }

  /** 只出按钮；维度分隔由调用方用 .chips__sep 竖线表示，label 行退役（省两行竖向空间） */
  function chipButtons(options, active, key) {
    return options
      .map(
        (o) =>
          `<button class="chip${o.value === active ? ' is-active' : ''}" aria-pressed="${o.value === active}" data-chip="${key}" data-value="${esc(
            o.value,
          )}">${esc(o.label)}</button>`,
      )
      .join('');
  }

  /** 「统计 | 列表 | 航迹图」分段切换。views 传入要展示哪几段。
      地图视图的叫法跟着出行方式走：飞行叫航迹图，铁路叫线路图，足迹叫轨迹图。 */
  function viewToggle(kind, active, views = ['stats', 'list', 'map']) {
    const label = {
      stats: '统计',
      list: kind === 'tracks' ? '轨迹' : '列表',
      map: { flights: '航迹图', rail: '线路图', tracks: '轨迹图' }[kind] || '地图',
    };
    return `<div class="vtoggle" role="tablist">
      ${views
        .map(
          (v) =>
            `<button class="vtoggle__btn${active === v ? ' is-active' : ''}" role="tab" aria-selected="${
              active === v
            }" tabindex="${active === v ? 0 : -1}" data-tview="${kind}:${v}">${label[v]}</button>`,
        )
        .join('')}
    </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 航迹图                                                              */
  /* ------------------------------------------------------------------ */

  /** 飞行：底部统计条的四个数字 */
  function flightStats(list) {
    const cities = new Set();
    let km = 0;
    list.forEach((f) => {
      cities.add(f.from.city);
      cities.add(f.to.city);
      km += f.distanceKm || 0;
    });
    return [
      { n: cities.size, label: '城市' },
      { n: list.length, label: '航段' },
      { n: (km / 10000).toFixed(1) + '万', label: '公里' },
      { n: new Set(list.map((f) => f.airline)).size, label: '航司' },
    ];
  }

  /** 铁路：同样四个数字，但「车站」比「车次种类」更有信息量 */
  function railStats(list) {
    const cities = new Set();
    const stations = new Set();
    let km = 0;
    list.forEach((r) => {
      cities.add(r.fromCity);
      cities.add(r.toCity);
      stations.add(r.from);
      stations.add(r.to);
      km += r.distanceKm || 0;
    });
    return [
      { n: cities.size, label: '城市' },
      { n: list.length, label: '车次' },
      { n: (km / 10000).toFixed(1) + '万', label: '公里' },
      { n: stations.size, label: '车站' },
    ];
  }

  function routeMapView(kind) {
    const isFlight = kind === 'flights';
    const accent = isFlight ? '#ffc247' : '#3fd6c5';
    return `<div class="tmap" style="--tmap-accent:${accent}">
      <div class="tmap__host" id="tmapHost"></div>
      <div class="tmap__switch">${viewToggle(kind, 'map')}</div>
    </div>`;
  }

  /** 统计页外壳：深色主题由 is-stats 承担，切换条在顶部 */
  function statsPage(kind, active, body) {
    // 足迹不要「轨迹图」tab（地图对徒步无信息量），只留 统计 + 轨迹
    const views = kind === 'tracks' ? ['stats', 'list'] : ['stats', 'list', 'map'];
    return `<div class="wrap wrap--stats">
  <div class="listhead">${viewToggle(kind, active, views)}</div>
  ${body}
</div>`;
  }

  /**
   * 把航迹图挂到 #tmapHost 上。
   * 年份筛选沿用列表页的 state，所以你在航迹图里拖到 2024，
   * 切回列表看到的也是 2024——两边是同一份筛选状态。
   */
  /** 首页游历城市地图：把三源并集的城市点亮。 */
  function mountCityMap() {
    const host = document.getElementById('cityMapHost');
    if (!host) return;
    M.routemap.renderCityMap(host, overview.citiesAll);
    host.setAttribute('role', 'img');
    host.setAttribute('aria-label', `游历城市分布图，共 ${overview.citiesAll.length} 座城市`);
    addMapExpandBtn(host);
  }

  /* ------------------------------------------------------------------ */
  /* 地图横屏展开                                                        */
  /* ------------------------------------------------------------------ */

  /**
   * 三类地图宿主（首页城市图 / 航迹图·线路图 / 足迹详情）共用的展开按钮。
   *
   * 不用 CSS rotate 硬转：转了之后腾讯 GL 的触摸坐标不会跟着映射，拖拽会乱。
   * 路线是——能全屏就全屏，全屏后尝试锁横屏（Android Chrome 支持，需要
   * fullscreen 前提）；iOS 没有这套 API，退化为全视口覆盖层，提示用户
   * 自己旋转手机。
   */
  function addMapExpandBtn(host) {
    if (!host || host.querySelector('.map-expand')) return;
    const btn = document.createElement('button');
    btn.className = 'map-expand';
    btn.type = 'button';
    btn.setAttribute('aria-label', '横屏展开地图');
    btn.innerHTML = icon.expand;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMapExpand(host, btn);
    });
    host.appendChild(btn);
  }

  function toggleMapExpand(host, btn) {
    const on = host.classList.toggle('is-expanded');
    document.body.classList.toggle('map-expanded', on);
    btn.innerHTML = on ? icon.shrink : icon.expand;
    btn.setAttribute('aria-label', on ? '收起地图' : '横屏展开地图');

    if (on) {
      const df = document.documentElement;
      const req = df.requestFullscreen || df.webkitRequestFullscreen;
      if (req) {
        Promise.resolve()
          .then(() => req.call(df))
          .then(() => {
            const lock = screen.orientation && screen.orientation.lock;
            return lock ? lock.call(screen.orientation, 'landscape') : null;
          })
          .catch(() => {
            /* iOS / 桌面不支持：is-expanded 覆盖层已经够用 */
          });
      }
    } else {
      if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }

    // 容器尺寸变了，捅一下 resize 让 GL 重算画布；transition 结束后再补一刀
    window.dispatchEvent(new Event('resize'));
    setTimeout(() => window.dispatchEvent(new Event('resize')), 350);
  }

  function mountRouteMap(kind) {
    const host = document.getElementById('tmapHost');
    if (!host) return;

    const isFlight = kind === 'flights';
    const accent = isFlight ? '#ffc247' : '#3fd6c5';

    M.routemap.render({
      container: host,
      kind,
      accent,
      years: isFlight ? flightYears.slice().sort((a, b) => a - b) : railYears.slice().sort((a, b) => a - b),
      year: isFlight ? state.flightYear : state.railYear,
      load(year) {
        let list = isFlight ? flights : rails;
        if (year !== 'all') {
          list = list.filter((x) => x.date && x.date.year === Number(year));
        }
        // 同步回全局状态，列表页和航迹图共用同一份筛选
        if (isFlight) state.flightYear = String(year);
        else state.railYear = String(year);

        return isFlight
          ? { items: list, stats: flightStats(list) }
          : { items: list, stats: railStats(list) };
      },
    });
    addMapExpandBtn(host);
  }

  /* ------------------------------------------------------------------ */
  /* 视图：概览                                                          */
  /* ------------------------------------------------------------------ */

  /* ------------------------------------------------------------------ */
  /* 视图：游历城市明细（#/cities）                                       */
  /* ------------------------------------------------------------------ */

  /**
   * 独立的二级页，不再是底部弹层：chips 只能横向翻一小段，长尾城市
   * （到访 1–2 次的）根本翻不到；明细要能搜、能一行行核对。
   * 顶栏的返回按钮由路由控制，直接分享 #/cities 也能打开。
   */
  function viewCities() {
    const all = overview.citiesAll;
    const q = state.cityQuery.trim().toLowerCase();
    const prov = (c) => M.cityProvince[c] || '';
    // 省份也进搜索：输「江西」能一次捞出萍乡/南昌/鹰潭/抚州/宜春/上饶
    const rows = q
      ? all.filter(
          ([c]) => String(c).toLowerCase().includes(q) || prov(c).toLowerCase().includes(q),
        )
      : all;
    // 排名按全量算：搜索后剩下的行仍显示它在总榜的名次，不会变成 1、2、3
    const rank = new Map(all.map(([c], i) => [c, i + 1]));
    const sum = all.reduce(
      (a, [, , o]) => ({
        f: a.f + (o.flight || 0),
        r: a.r + (o.rail || 0),
        t: a.t + (o.track || 0),
      }),
      { f: 0, r: 0, t: 0 },
    );
    // 省份去重计数，给统计条用
    const provCount = new Set(all.map(([c]) => prov(c)).filter(Boolean)).size;

    const list = rows
      .map(([city, total, o]) => {
        const p = prov(city);
        return `<div class="cityrow">
      <span class="cityrow__rank">${rank.get(city)}</span>
      <span class="cityrow__place">${
        p && p !== city ? `<i>${esc(p)}</i>` : ''
      }${esc(city)}</span>
      <span class="cityrow__n">${total} 次</span>
      <span class="cityrow__src">
        ${o.flight ? `<i class="src src--flight">飞 ${o.flight}</i>` : ''}
        ${o.rail ? `<i class="src src--rail">铁 ${o.rail}</i>` : ''}
        ${o.track ? `<i class="src src--track">徒 ${o.track}</i>` : ''}
      </span>
    </div>`;
      })
      .join('');

    return `<div class="wrap"><div class="controls">
    <div class="searchrow"><input class="search" type="search" id="q-city" data-q="cityQuery" aria-label="搜索城市或省份" placeholder="搜城市 / 省份" value="${esc(state.cityQuery)}"></div>
  </div>

  <div class="citysum">
    <div><b>${all.length}</b><span>座城市</span></div>
    <div><b>${sum.f}</b><span>飞行到访</span></div>
    <div><b>${sum.r}</b><span>铁路到访</span></div>
    <div><b>${sum.t}</b><span>足迹到访</span></div>
  </div>

  <div class="section__head">
    <h2 class="section__title">${q ? `${rows.length} 个匹配` : '按到访次数'}</h2>
    <span class="section__hint">${q ? `共 ${all.length} 座` : `${provCount} 个省级区划`}</span>
  </div>

  <div class="card citylist">${list || '<div class="empty">没有匹配的城市 <button class="btn btn--ghost" data-clearfilters>清除筛选</button></div>'}</div>

  <p class="citynote">飞行、铁路按<strong>每段的到达城市</strong>计（换乘经停也算一次到访）；足迹按轨迹所在城市计。三源合并后按次数降序，城市前的灰字是所属省级行政区。</p></div>`;
  }

  function viewHome() {
    // 跨度取三源（航班/铁路/轨迹）并集（firstDate/lastDate 已在 computeOverview
    // 里改为三源）；年份段也从跨度推导，不再用 overview.years（那是航班+铁路
    // 的并集，轨迹年份超出时会跟前面的日期自相矛盾）。
    const spanText =
      overview.firstDate && overview.lastDate
        ? `${overview.firstDate} → ${overview.lastDate} · ${overview.firstDate.slice(
            0,
            4,
          )}–${overview.lastDate.slice(0, 4)} 年`
        : '';

    // 逐年柱状图：一段一年，蓝色是航班、青色是铁路，堆叠成出行总量
    const maxTotal = Math.max(
      1,
      ...overview.years.map(
        (y) => (overview.flightsByYear.get(y) || 0) + (overview.railsByYear.get(y) || 0),
      ),
    );

    const bars = overview.years
      .map((y) => {
        const f = overview.flightsByYear.get(y) || 0;
        const r = overview.railsByYear.get(y) || 0;
        const total = f + r;
        const h = (v) => `${Math.round((v / maxTotal) * 100)}%`;
        return `<div class="bars__col" title="${y} 年：航班 ${f} 段，铁路 ${r} 段">
  <span class="bars__n">${total || ''}</span>
  <div style="width:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:0;height:100%">
    <div class="bars__bar bars__bar--rail" style="${r ? `height:${h(r)}` : 'display:none'}"></div>
    <div class="bars__bar" style="${f ? `height:${h(f)}` : 'display:none'}"></div>
  </div>
</div>`;
      })
      .join('');

    const yearLabels = overview.years
      .map((y) => `<span>${String(y).slice(2)}</span>`)
      .join('');

    // 最近行程：航班和铁路混在一起按日期排，这才是「最近发生了什么」
    const recent = [
      ...flights.map((f) => ({
        date: f.dateRaw,
        html: `<div class="waypoint"><div class="waypoint__idx">${icon.planeSmall}</div>
          <div class="waypoint__name">${esc(f.from.city)} → ${esc(f.to.city)}</div>
          <span class="tag tag--neutral">${esc(f.flightNo)}</span></div>`,
      })),
      ...rails.map((r) => ({
        date: r.dateRaw,
        html: `<div class="waypoint"><div class="waypoint__idx" style="background:var(--rail-soft);color:var(--rail)">${icon.pin}</div>
          <div class="waypoint__name">${esc(r.from.replace('站', ''))} → ${esc(r.to.replace('站', ''))}</div>
          <span class="tag tag--rail">${esc(r.train)}</span></div>`,
      })),
    ]
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 8);

    const topRoutes = overview.routes.slice(0, 5);

    return `<div class="wrap">
  <section class="hero">
    <div class="hero__eyebrow">${esc(M.site.tagline)}</div>
    <!-- 页面 h1 由 render() 注入 sr-only 版本；这里只是视觉主标题，降级为 p 避免一页两个 h1 -->
    <p class="hero__title">${esc(M.site.title)}</p>
    <div class="hero__sub">${esc(spanText)}</div>
    <div class="hero__horizon">记录截至 ${esc(
      [...flights.map((f) => f.dateRaw), ...rails.map((r) => r.dateRaw), ...tracks.map((t) => t.date)]
        .filter(Boolean)
        .sort()
        .pop() || '—',
    )}</div>
    <div class="hero__grid">
      <div class="hero__stat"><b>${overview.flightCount}</b><span>段航班</span></div>
      <div class="hero__stat"><b>${overview.railCount}</b><span>段铁路</span></div>
      <div class="hero__stat"><b>${overview.trackCount}</b><span>条轨迹</span></div>
    </div>
  </section>

  <section class="section">
    <div class="stat-grid">
      <div class="stat">
        <div class="stat__label">累计飞行里程${state.distMode === 'est' ? '（估算航路）' : ''}</div>
        <div class="stat__value">${U.formatNumber(Math.round(state.distMode === 'est' ? flights.reduce((a, f) => a + (U.estFlightKm(f.distanceKm) || 0), 0) : overview.distanceSum))}<small>km</small></div>
        <div class="stat__foot">${state.distMode === 'est' ? '直线×分档系数（<800km 1.08 / ≥800km 1.12），估算' : '按城市间直线距离估算，约绕地球 ' + (overview.distanceSum / 40075).toFixed(1) + ' 圈'}</div>
      </div>
      <div class="stat">
        <div class="stat__label">游历城市</div>
        <div class="stat__value">${overview.citiesAll.length}<small>座</small></div>
        <div class="stat__foot">航班 + 铁路 + 徒步三源并集 · 铁路经停 ${overview.stationCount} 站</div>
      </div>
      <div class="stat">
        <div class="stat__label">已知票价合计</div>
        <div class="stat__value">¥${U.formatNumber(overview.fareSum)}</div>
        <div class="stat__foot">${overview.fareCount} 段有票价 · 均价 ¥${U.formatNumber(
          Math.round(overview.fareAvg),
        )}</div>
      </div>
      <div class="stat">
        <div class="stat__label">准点率</div>
        <div class="stat__value">${Math.round(overview.onTimeRate * 100)}<small>%</small></div>
        <div class="stat__foot">${overview.onTime}/${overview.delayKnown} 段 · 到达不晚于计划 15 分钟</div>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="section__head">
      <h2 class="section__title">游历城市</h2>
      <span class="section__hint">${overview.citiesAll.length} 座 · 按到访次数
        <a class="hintbtn" href="#/cities">查看明细</a></span>
    </div>
    <div class="chips">
      ${overview.citiesAll
        .map(([city, total, o]) => {
          const parts = [
            o.flight ? `飞${o.flight}` : '',
            o.rail ? `铁${o.rail}` : '',
            o.track ? `徒${o.track}` : '',
          ].filter(Boolean).join(' · ');
          return `<span class="chip"><b>${esc(city)}</b><small>${total} 次${parts ? ' · ' + parts : ''}</small></span>`;
        })
        .join('')}
    </div>
    <div class="citymap" id="cityMapHost"></div>
  </section>

  <section class="section">
    <div class="section__head">
      <h2 class="section__title">逐年出行</h2>
      <span class="section__hint">${overview.years[0]}–${
      overview.years[overview.years.length - 1]
    }</span>
    </div>
    <div class="card">
      <div class="bars">
        <div class="bars__row">${bars}</div>
        <div class="bars__x">${yearLabels}</div>
      </div>
      <div class="legend">
        <span><i style="background:var(--brand)"></i>航班</span>
        <span><i style="background:var(--rail)"></i>铁路</span>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="section__head"><h2 class="section__title">最常飞的航线</h2></div>
    <div class="card panel" style="margin-top:0">
      <div class="waypoints">
        ${topRoutes
          .map(
            ([name, n], i) => `<div class="waypoint">
          <div class="waypoint__idx">${i + 1}</div>
          <div class="waypoint__name">${esc(name)}</div>
          <span class="tag tag--neutral">${n} 次</span>
        </div>`,
          )
          .join('')}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="section__head"><h2 class="section__title">最近行程</h2></div>
    <div class="card panel" style="margin-top:0">
      <div class="waypoints">${recent.map((r) => r.html).join('')}</div>
    </div>
  </section>

  ${deferredInstall && !installDismissed ? `<div class="banner"><span>把 MyWorld 安装到主屏幕，离线也能开</span><span class="row"><button class="btn" data-install="1">安装</button><button class="btn btn--ghost" data-dismissinstall="1">✕</button></span></div>` : ''}
  <section class="section">
    <div class="section__head"><h2 class="section__title">年度报告</h2></div>
    <div class="btnrow"><a class="btn" href="#/year/${new Date().getFullYear()}">查看 ${new Date().getFullYear()} 年度报告</a></div>
  </section>
  <section class="section">
    <div class="section__head"><h2 class="section__title">离线 / 导出</h2></div>
    <div class="btnrow"><button class="btn" data-pack="dl">下载离线包</button><button class="btn btn--ghost" data-pack="rm">清除</button><span class="t12 dim" id="packState">${offlinePack ? '已下载 · 断网可浏览' : '未下载'}</span></div>
    <p class="footnote">离线包 = 5 个列表 + 全部轨迹原始点（约 1 MB，不含 GPX 文件），存 IndexedDB；断网时整站含地图可浏览。</p>
  </section>
  <section class="section">
    <div class="section__head"><h2 class="section__title">导出数据</h2></div>
    <p class="export__hint">
      全站行程的机器可读副本：JSON 与 assets/data/ 下的原始数组同构，适合备份或自己再分析；
      CSV 带 UTF-8 BOM，Excel 直接打开中文不乱码。
    </p>
    <div class="export__btns">
      <button class="btn" type="button" data-export="json">${icon.download} JSON</button>
      <button class="btn" type="button" data-export="csv">${icon.download} CSV</button>
    </div>
  </section>

  <p class="footnote">
    飞行里程按城市间直线距离估算（民航实际航路比直线长 5%~15%，所以这是个下界）。
    爬升按 10 米阈值过滤高度抖动后累加，与其他工具的数字天然会有差异。
  </p>
</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 视图：飞行                                                          */
  /* ------------------------------------------------------------------ */

  function viewFlights() {
    // 统计：永远看全量，筛选 chips 是列表页的事
    if (state.flightView === 'stats') {
      return statsPage('flights', 'stats', M.stats.flightView(flights, overview));
    }

    // 航迹图模式：整页都是地图，筛选（年份）由地图上的时间轴接管
    if (state.flightView === 'map') return routeMapView('flights');

    let list = flights;
    if (state.flightYear !== 'all') list = list.filter((f) => f.date && f.date.year === +state.flightYear);
    if (state.flightAirline !== 'all') list = list.filter((f) => f.airline === state.flightAirline);
    if (state.flightQuery.trim()) {
      const q = state.flightQuery.trim().toLowerCase();
      list = list.filter((f) =>
        [f.flightNo, f.airline, f.from.raw, f.to.raw, f.from.city, f.to.city, f.dateRaw, f.aircraft, f.reg, f.cabin, f.seat]
          .join(' ').toLowerCase().includes(q),
      );
    }

    const km = list.reduce((s, f) => s + (state.distMode === 'est' ? U.estFlightKm(f.distanceKm) || 0 : f.distanceKm || 0), 0);
    const fare = list.reduce((s, f) => s + (f.price || 0), 0);

    return `<div class="wrap">
  <div class="listhead">
    ${viewToggle('flights', 'list')}
  </div>
  <div class="controls">
    <div class="searchrow"><input class="search" type="search" id="q-flight" data-q="flightQuery" aria-label="搜索航班" placeholder="搜航班号 / 城市 / 机场 / 机型 / 日期" value="${esc(state.flightQuery)}"></div>
    <div class="seg" role="group" aria-label="里程口径">
      <button class="${state.distMode === 'line' ? 'on' : ''}" data-dist="line">直线距离</button>
      <button class="${state.distMode === 'est' ? 'on' : ''}" data-dist="est">估算航路</button>
    </div>
    <div class="chips">${chipButtons(
      [{ value: 'all', label: '全部年份' }, ...flightYears.map((y) => ({ value: String(y), label: `${y}` }))],
      state.flightYear,
      'flightYear',
    )}<span class="chips__sep" aria-hidden="true"></span>${chipButtons(
      [{ value: 'all', label: '全部航司' }, ...airlineNames.map((a) => ({ value: a, label: a }))],
      state.flightAirline,
      'flightAirline',
    )}</div>
  </div>

  <div class="section__head">
    <h2 class="section__title" aria-live="polite">${list.length} 段航班</h2>
    <span class="section__hint">${U.formatNumber(Math.round(km))} km · ¥${U.formatNumber(fare)}</span>
  </div>

  ${list.length ? grouped(list, flightCard, (f) => f.date) : '<div class="empty">这个筛选条件下没有记录 <button class="btn btn--ghost" data-clearfilters>清除筛选</button></div>'}
</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 视图：铁路                                                          */
  /* ------------------------------------------------------------------ */

  function viewRail() {
    if (state.railView === 'stats') {
      return statsPage('rail', 'stats', M.stats.railView(rails));
    }

    if (state.railView === 'map') return routeMapView('rail');

    let list = rails;
    if (state.railYear !== 'all') list = list.filter((r) => r.date && r.date.year === +state.railYear);
    if (state.railQuery.trim()) {
      const q = state.railQuery.trim().toLowerCase();
      list = list.filter((r) =>
        [r.train, r.from, r.to, r.fromCity, r.toCity, r.note, r.dateRaw, r.seat].join(' ').toLowerCase().includes(q),
      );
    }

    const seatKinds = new Map();
    list.forEach((r) => seatKinds.set(r.seatKind, (seatKinds.get(r.seatKind) || 0) + 1));

    // 归并发生在**筛选之后**：搜「G3264」只剩一段，卡片自然退化成单段，
    // 不会因为词条把整次出行都拽出来。
    const trips = U.buildRailTrips(list);
    const merged = trips.length < list.length;
    const countText = merged ? `${list.length} 段 · ${trips.length} 次出行` : `${list.length} 段行程`;

    return `<div class="wrap">
  <div class="listhead">
    ${viewToggle('rail', 'list')}
  </div>
  <div class="controls">
    <div class="searchrow"><input class="search" type="search" id="q-rail" data-q="railQuery" aria-label="搜索铁路行程" placeholder="搜车次 / 车站 / 城市 / 备注" value="${esc(state.railQuery)}"></div>
    <div class="chips">${chipButtons(
      [{ value: 'all', label: '全部年份' }, ...railYears.map((y) => ({ value: String(y), label: `${y}` }))],
      state.railYear,
      'railYear',
    )}</div>
  </div>

  <div class="section__head">
    <h2 class="section__title" aria-live="polite">${countText}</h2>
    <span class="section__hint">${[...seatKinds.entries()].map(([k, v]) => `${k} ${v}`).join(' · ')}</span>
  </div>

  ${
    trips.length
      ? grouped(
          trips,
          (t) => (t.legs.length > 1 ? tripCard(t) : railCard(t.legs[0])),
          (t) => t.date,
          merged ? '次出行' : '段',
        )
      : '<div class="empty">这个筛选条件下没有记录 <button class="btn btn--ghost" data-clearfilters>清除筛选</button></div>'
  }

  <div class="fold" id="voided">
    <button class="fold__btn" data-fold aria-expanded="false">
      <span>退票与改签原票</span>
      <span class="fold__count">${voided.length} 条未成行</span>
      <span class="fold__chev">${icon.chevron}</span>
    </button>
    <div class="fold__body">
      ${voided
        .map(
          (v) => `<div class="voided">
        <span class="voided__no">${esc(v.train)}</span>
        <span class="voided__route">${esc(v.from)} → ${esc(v.to)}</span>
        <span class="voided__why">${esc(v.reason)}</span>
      </div>`,
        )
        .join('')}
      <p class="footnote">这些票没有实际乘坐，所以不计入上面的行程数；留在这里是为了让「当初计划过什么」也有据可查。</p>
    </div>
  </div>
</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 视图：足迹                                                          */
  /* ------------------------------------------------------------------ */

  function viewTracks() {
    if (!tracks.length) {
      return '<div class="wrap"><div class="empty">还没有轨迹。把 GPX 放进 tools/source/ 再跑一次构建脚本。</div></div>';
    }

    if (state.trackView === 'stats') {
      return statsPage('tracks', 'stats', M.stats.trackView(tracks));
    }

    let tlist = tracks;
    // 「越野跑」同时涵盖 race（完赛比赛）和 run——已完赛的全是越野跑，
    // 没必要单独留一个「已完赛」筛选维度
    if (state.trackKind !== 'all') {
      tlist = tlist.filter((t) =>
        state.trackKind === 'run'
          ? t.kind === 'run' || t.kind === 'race'
          : t.kind === state.trackKind,
      );
    }
    if (state.trackQuery.trim()) {
      const q = state.trackQuery.trim().toLowerCase();
      tlist = tlist.filter((t) => [t.name, t.region, t.date].join(' ').toLowerCase().includes(q));
    }

    const trackCard = (t) => {
      const s = t.stats;
      const mv = s.movingSpeedKmh ? s.movingSpeedKmh.toFixed(1) : null;
      // ITRA 摘要：积分读到了就显示，没读到（null）只留表现与等强配速
      const itraLine = t.itra
        ? `<div class="track__itra">ITRA${
            t.itra.points == null ? '' : ` ${t.itra.points} 分 ·`
          } 表现 ${t.itra.perf} · 等强 ${t.itra.equivPace} · 总排名 ${t.itra.overall}</div>`
        : '';
      return `<button class="track" data-track="${esc(t.id)}">
  <div class="track__head">
    <div class="track__pill" style="background:${t.color}">${icon.pin}</div>
    <div style="flex:1;min-width:0">
      <div class="track__name">${esc(t.name)}</div>
      <div class="track__region">${esc(t.region)} · ${esc(t.date)}</div>
    </div>
    <span class="tag ${(KIND_TAG[t.kind] || ['轨迹', 'tag--neutral'])[1]}">${
        (KIND_TAG[t.kind] || ['轨迹'])[0]
      }</span>
  </div>
  <div class="track__stats">
    <div class="track__stat"><b>${s.distanceKm}</b><span>公里</span></div>
    <div class="track__stat"><b>${U.formatNumber(s.ascentM)}</b><span>爬升 m</span></div>
    <div class="track__stat"><b>${mv || (s.durationSec ? U.formatSeconds(s.durationSec) : '—')}</b><span>${
        mv ? 'km/h 移动' : '用时'
      }</span></div>
  </div>
  ${itraLine}
</button>`;
    };

    return `<div class="wrap">
  <div class="listhead">
    ${viewToggle('tracks', 'list', ['stats', 'list'])}
  </div>
  <div class="controls">
    <div class="searchrow"><input class="search" type="search" id="q-track" data-q="trackQuery" aria-label="搜索轨迹" placeholder="搜轨迹名 / 地区 / 日期" value="${esc(state.trackQuery)}"></div>
    <div class="chips">${chipButtons([
      { value: 'all', label: '全部类型' },
      { value: 'hike', label: '徒步' },
      { value: 'run', label: '越野跑' },
    ], state.trackKind, 'trackKind')}</div>
  </div>
  <div class="section__head" style="margin-top:16px">
    <h2 class="section__title" aria-live="polite">${tlist.length} 条轨迹</h2>
    <span class="section__hint">共 ${U.formatNumber(
      Math.round(tlist.reduce((s, t) => s + t.stats.distanceKm, 0)),
    )} 公里</span>
  </div>
  ${
    tlist.length
      ? grouped(tlist, trackCard, (t) => ({ year: t.date ? String(t.date).slice(0, 4) : '未知' }), '条')
      : '<div class="empty">这个筛选条件下没有记录 <button class="btn btn--ghost" data-clearfilters>清除筛选</button></div>'
  }
</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* P2-4 全离线数据包（IndexedDB）+ PWA 安装                              */
  /* ------------------------------------------------------------------ */

  let offlinePack = null;
  let deferredInstall = null;
  let installDismissed = false;

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('myworld-pack', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pack');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function packGet() {
    const db = await idb();
    return new Promise((res, rej) => {
      const q = db.transaction('pack', 'readonly').objectStore('pack').get('v1');
      q.onsuccess = () => res(q.result || null);
      q.onerror = () => rej(q.error);
    });
  }
  async function packPut(v) {
    const db = await idb();
    return new Promise((res, rej) => {
      const q = db.transaction('pack', 'readwrite').objectStore('pack').put(v, 'v1');
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function packDel() {
    const db = await idb();
    return new Promise((res, rej) => {
      const q = db.transaction('pack', 'readwrite').objectStore('pack').delete('v1');
      q.onsuccess = () => res();
      q.onerror = () => rej(q.error);
    });
  }
  async function loadPack() {
    try {
      offlinePack = await packGet();
    } catch (_) {
      return false;
    }
    if (!offlinePack) return false;
    M.flights = offlinePack.lists.flights;
    M.rail = offlinePack.lists.rail;
    M.railVoided = offlinePack.lists.voided;
    M.tracks = offlinePack.lists.tracks;
    M.chronicles = offlinePack.lists.chronicles || [];
    return true;
  }
  async function downloadPack() {
    const st = document.getElementById('packState');
    if (st) st.textContent = '下载中…';
    const [f, r, v, t, c] = await Promise.all([
      fetch('/api/flights').then((x) => x.json()),
      fetch('/api/rail').then((x) => x.json()),
      fetch('/api/rail-voided').then((x) => x.json()),
      fetch('/api/tracks').then((x) => x.json()),
      fetch('/api/chronicles').then((x) => x.json()).catch(() => []),
    ]);
    const lists = { flights: f, rail: r, voided: v, tracks: t, chronicles: c };
    const raw = {};
    const queue = t.slice();
    const worker = async () => {
      while (queue.length) {
        const tr = queue.shift();
        try {
          const g = await fetch(`/api/tracks/${encodeURIComponent(tr.id)}/raw`).then((x) => x.json());
          raw[tr.id] = g.parts;
        } catch (_) { /* 单条失败不阻断整包 */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    await packPut({ lists, raw, savedAt: Date.now() });
    offlinePack = { lists, raw };
    if (st) st.textContent = `已下载 · ${Object.keys(raw).length} 条轨迹 · 断网可浏览`;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    render('keep');
  });

  /* ------------------------------------------------------------------ */
  /* P2-1 年度报告 + 浅色明信片分享卡                                     */
  /* ------------------------------------------------------------------ */

  function yearData(year) {
    // 航班/铁路的 date 是 {year,month,day} 对象，轨迹是字符串；统一取年
    const yOf = (d) => (d && d.year ? String(d.year) : String(d).slice(0, 4));
    const fl = flights.filter((f) => yOf(f.date) === year);
    const ra = rails.filter((r) => yOf(r.date) === year);
    const tr = tracks.filter((t) => yOf(t.date) === year);
    const routes = new Map();
    for (const f of fl) {
      const k = [f.fromCity, f.toCity].sort().join(' ⇄ ');
      routes.set(k, (routes.get(k) || 0) + 1);
    }
    const top = [...routes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const longest = tr.slice().sort((a, b) => b.stats.distanceKm - a.stats.distanceKm)[0] || null;
    return {
      fl, ra, tr, top, longest,
      flyKm: fl.reduce((a, f) => a + (f.distanceKm || 0), 0),
      hikeKm: tr.reduce((a, t) => a + t.stats.distanceKm, 0),
      asc: tr.reduce((a, t) => a + t.stats.ascentM, 0),
      cities: new Set([...fl.map((f) => f.fromCity), ...fl.map((f) => f.toCity), ...ra.map((r) => r.fromCity), ...ra.map((r) => r.toCity), ...tr.map((t) => (t.region || '').split('·')[1] || '')].filter(Boolean)).size,
    };
  }

  function viewYear(year) {
    const d = yearData(year);
    return `<div class="wrap">
  <div class="hero-year"><span class="hero-year__y num">${esc(year)}</span><span class="mut">这一年，你在路上</span></div>
  <div class="stat-grid">
    <div class="stat"><div class="stat__label">段航班</div><div class="stat__value">${d.fl.length}</div></div>
    <div class="stat"><div class="stat__label">段铁路</div><div class="stat__value">${d.ra.length}</div></div>
    <div class="stat"><div class="stat__label">条轨迹</div><div class="stat__value">${d.tr.length}</div></div>
    <div class="stat"><div class="stat__label">飞行 km（直线）</div><div class="stat__value">${U.formatNumber(Math.round(d.flyKm))}</div></div>
    <div class="stat"><div class="stat__label">徒步 km</div><div class="stat__value">${U.formatNumber(Math.round(d.hikeKm))}</div></div>
    <div class="stat"><div class="stat__label">爬升 m</div><div class="stat__value">${U.formatNumber(d.asc)}</div></div>
  </div>
  <div class="panel">
    <h2 class="panel__title">最常飞航线</h2>
    ${d.top.map(([k, n]) => `<div class="split"><span class="split__km" style="width:auto;flex:1">${esc(k)}</span><span class="split__pace num">${n} 次</span></div>`).join('') || '<div class="empty">本年无航班</div>'}
    ${d.longest ? `<p class="footnote">最长轨迹：${esc(d.longest.name)} · ${d.longest.stats.distanceKm} km</p>` : ''}
  </div>
  <div class="panel">
    <h2 class="panel__title">分享明信片（1200×630 · 浅色）</h2>
    <canvas id="yearCard" width="1200" height="630" class="year-card"></canvas>
    <div class="btnrow"><button class="btn" data-yearcard="${esc(year)}">下载 PNG</button><a class="btn btn--ghost" href="#/">返回概览</a></div>
    <p class="footnote">客户端 canvas 绘制，不上传服务端；og:image 待自定义域名。</p>
  </div>
</div>`;
  }

  function drawYearCard(year) {
    const c = document.getElementById('yearCard');
    if (!c) return;
    const d = yearData(year);
    const g = c.getContext('2d');
    g.fillStyle = '#f7f4ee'; g.fillRect(0, 0, 1200, 630);
    g.strokeStyle = '#d8d2c6'; g.lineWidth = 2; g.strokeRect(24, 24, 1152, 582);
    g.fillStyle = '#8a8375'; g.font = '400 26px -apple-system,PingFang SC,sans-serif';
    g.fillText('MYWORLD · 年度行程明信片', 60, 80);
    g.fillStyle = '#2a2620'; g.font = '800 130px -apple-system,PingFang SC,sans-serif';
    g.fillText(year, 60, 230);
    g.fillStyle = '#6b6455'; g.font = '400 32px -apple-system,PingFang SC,sans-serif';
    g.fillText('这一年，你在路上', 60, 285);
    const stats = [[String(d.fl.length), '段航班'], [String(d.ra.length), '段铁路'], [String(d.tr.length), '条轨迹'], [U.formatNumber(Math.round(d.flyKm)), '飞行 km']];
    stats.forEach((s2, i) => {
      const x = 60 + i * 280;
      g.fillStyle = '#efe9df'; g.fillRect(x, 330, 250, 140);
      g.fillStyle = '#1b6ff0'; g.font = '700 52px -apple-system,PingFang SC,sans-serif'; g.fillText(s2[0], x + 22, 400);
      g.fillStyle = '#8a8375'; g.font = '400 24px -apple-system,PingFang SC,sans-serif'; g.fillText(s2[1], x + 22, 442);
    });
    g.fillStyle = '#6b6455'; g.font = '400 24px -apple-system,PingFang SC,sans-serif';
    g.fillText(d.top.map(([k, n]) => `${k} ${n}次`).join('  ·  ') || '本年无航班', 60, 540);
    g.strokeStyle = '#b42318'; g.lineWidth = 3; g.beginPath(); g.arc(1080, 110, 62, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#b42318'; g.font = '700 26px -apple-system,PingFang SC,sans-serif'; g.textAlign = 'center';
    g.fillText('POST', 1080, 102); g.fillText('CARD', 1080, 132); g.textAlign = 'left';
  }

  /* ------------------------------------------------------------------ */
  /* 视图：大事记（PRD 04）                                              */
  /* ------------------------------------------------------------------ */

  const CHRON_CAT_LABEL = { life: '生活', travel: '旅行', work: '工作', milestone: '里程碑', other: '其他' };

  /** 列表日期列去年份（年份在组头）；精度不足时如实显示月或空。 */
  function chronDateCol(at) {
    const v = String(at || '');
    return v.length >= 7 ? v.slice(5) : '—';
  }

  /** 受限 Markdown：先转义再只放行 段落/粗体/斜体/链接(http)/无序列表/引用。 */
  function mdInline(raw) {
    const re = /\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(raw))) {
      out += esc(raw.slice(last, m.index));
      if (m[1] !== undefined) {
        out += /^https?:\/\//i.test(m[2])
          ? `<a href="${esc(m[2])}" target="_blank" rel="noopener noreferrer">${esc(m[1])}</a>`
          : esc(m[0]);
      } else if (m[3] !== undefined) out += `<strong>${esc(m[3])}</strong>`;
      else out += `<em>${esc(m[4])}</em>`;
      last = re.lastIndex;
    }
    return out + esc(raw.slice(last));
  }
  function mdRestricted(src) {
    const lines = String(src || '').split(/\r?\n/);
    let html = '';
    let para = [];
    let list = [];
    let quote = [];
    const flushP = () => { if (para.length) { html += `<p>${mdInline(para.join(' '))}</p>`; para = []; } };
    const flushL = () => { if (list.length) { html += `<ul>${list.map((x) => `<li>${mdInline(x)}</li>`).join('')}</ul>`; list = []; } };
    const flushQ = () => { if (quote.length) { html += `<blockquote>${mdInline(quote.join(' '))}</blockquote>`; quote = []; } };
    for (const ln of lines) {
      const t = ln.trim();
      if (!t) { flushP(); flushL(); flushQ(); continue; }
      if (/^[-*]\s+/.test(t)) { flushP(); flushQ(); list.push(t.replace(/^[-*]\s+/, '')); continue; }
      if (/^>\s?/.test(t)) { flushP(); flushL(); quote.push(t.replace(/^>\s?/, '')); continue; }
      flushL(); flushQ(); para.push(t);
    }
    flushP(); flushL(); flushQ();
    return html || '<p class="mut">（无正文）</p>';
  }

  function viewChronicles() {
    if (!chronicles.length) {
      return '<div class="wrap"><div class="empty">还没有大事记。打开 chronicle-admin.html 写第一条。</div></div>';
    }
    let list = chronicles;
    if (state.chronCat !== 'all') list = list.filter((c) => c.category === state.chronCat);
    if (state.chronQuery.trim()) {
      const q = state.chronQuery.trim().toLowerCase();
      list = list.filter((c) => [c.title, c.body, c.place].join(' ').toLowerCase().includes(q));
    }
    const card = (c) => `
  <a class="chron" href="#/chronicle/${encodeURIComponent(c.id)}" data-imp="${c.importance}">
    <span class="chron__dot" aria-hidden="true"></span>
    <span class="chron__date num">${esc(chronDateCol(c.occurredAt))}</span>
    <span class="chron__main">
      <span class="chron__title">${esc(c.title)}</span>
      <span class="chron__meta">${esc(c.place || '')}${c.links.length ? ` · 关联 ${c.links.length} 条行程` : ''}</span>
    </span>
    <span class="tag tag--neutral chron__cat">${esc(CHRON_CAT_LABEL[c.category] || c.category)}</span>
  </a>`;
    return `<div class="wrap">
  <div class="controls">
    <div class="searchrow"><input class="search" type="search" id="q-chron" data-q="chronQuery" aria-label="搜索大事记" placeholder="搜标题 / 正文 / 地点" value="${esc(state.chronQuery)}"></div>
    <div class="chips">${chipButtons(
      [{ value: 'all', label: '全部' }].concat(Object.keys(CHRON_CAT_LABEL).map((k) => ({ value: k, label: CHRON_CAT_LABEL[k] }))),
      state.chronCat, 'chronCat',
    )}</div>
  </div>
  <div class="section__head" style="margin-top:16px">
    <h2 class="section__title" aria-live="polite">${list.length} 条大事记</h2>
  </div>
  ${list.length
    ? grouped(list, card, (c) => ({ year: String(c.occurredAt).slice(0, 4) }), '条')
    : '<div class="empty">这个筛选条件下没有记录 <button class="btn btn--ghost" data-clearfilters>清除筛选</button></div>'}
</div>`;
  }

  function chronLinkRow(l) {
    if (l.type === 'track') {
      const t = tracks.find((x) => x.id === l.id);
      return `<a class="chron-link" href="#/track/${encodeURIComponent(l.id)}">
        <span class="tag tag--ok">轨迹</span>
        <span class="chron-link__name">${esc(t ? t.name : l.name)}</span>
        <span class="chron-link__meta num">${t ? `${t.stats.distanceKm} km · +${t.stats.ascentM} m` : ''}${l.note ? ` · ${esc(l.note)}` : ''}</span>
      </a>`;
    }
    if (l.type === 'rail') {
      const r = rails.find((x) => String(x.id) === String(l.id));
      return `<div class="chron-link">
        <span class="tag tag--rail">铁路</span>
        <span class="chron-link__name">${esc(r ? `${r.train} ${r.from} → ${r.to}` : l.name)}</span>
        <span class="chron-link__meta num">${esc(r ? r.date : l.date || '')}${l.note ? ` · ${esc(l.note)}` : ''}</span>
      </div>`;
    }
    const f = flights.find((x) => String(x.id) === String(l.id));
    return `<div class="chron-link">
      <span class="tag tag--amber">航班</span>
      <span class="chron-link__name">${esc(f ? `${f.flightNo} ${f.fromCity} → ${f.toCity}` : l.name)}</span>
      <span class="chron-link__meta num">${esc(f ? f.date : l.date || '')}${l.note ? ` · ${esc(l.note)}` : ''}</span>
    </div>`;
  }

  function viewChronicleDetail(id) {
    const c = chronicles.find((x) => x.id === id);
    if (!c) return '<div class="wrap"><div class="empty">找不到这条大事记</div></div>';
    const range = c.occurredTo ? `${esc(c.occurredAt)} → ${esc(c.occurredTo)}` : esc(c.occurredAt);
    const groups = ['flight', 'rail', 'track']
      .map((tp) => ({ tp, rows: c.links.filter((l) => l.type === tp) }))
      .filter((g) => g.rows.length);
    return `<div class="wrap">
  <div class="panel" style="margin-top:16px">
    <div class="chron-detail__head">
      <span class="chron-detail__date num">${range}</span>
      <span class="tag tag--neutral">${esc(CHRON_CAT_LABEL[c.category] || c.category)}</span>
    </div>
    <h2 class="panel__title">${esc(c.title)}</h2>
    ${c.place ? `<div class="chron-detail__place">${esc(c.place)}</div>` : ''}
    <div class="md">${mdRestricted(c.body)}</div>
    ${c.source ? `<p class="footnote">来源：${esc(c.source)}</p>` : ''}
  </div>
  ${groups.length ? `<div class="panel">
    <h2 class="panel__title">相关行程</h2>
    ${groups.map((g) => g.rows.map(chronLinkRow).join('')).join('')}
  </div>` : ''}
  <div class="btnrow"><a class="btn btn--ghost" href="#/chronicles">返回大事记</a></div>
</div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 视图：轨迹详情                                                      */
  /* ------------------------------------------------------------------ */

  let mapRef = null;
  let lastMapKey = null;

  /** 按累计距离每 1 km 切段：配速（移动时间/距离）、爬升。末段不足 1 km 标 partial。 */
  function computeSplits(t) {
    const segs = t._segs;
    if (!segs || !segs.length) return [];
    const REST = 10 * 60 * 1000;
    const buckets = [];
    let dist = 0;
    let last = null;
    for (const seg of segs) {
      for (const p of seg) {
        if (last) {
          const d = M.geo.haversine(last, p) / 1000; // haversine 返回米，切段用 km
          const dt = p.time && last.time ? Date.parse(p.time) - Date.parse(last.time) : 0;
          const moving = dt >= 0 && dt <= REST;
          const de = (p.ele || 0) - (last.ele || 0);
          let remain = d;
          let from = dist;
          while (remain > 1e-9 && d > 0) {
            const bi = Math.floor(from);
            const take = Math.min(remain, bi + 1 - from);
            const b = buckets[bi] || (buckets[bi] = { km: bi + 1, dist: 0, sec: 0, asc: 0 });
            b.dist += take;
            if (moving) b.sec += (dt / 1000) * (take / d); // dt 为毫秒
            if (de > 0) b.asc += de * (take / d);
            from += take;
            remain -= take;
          }
          dist += d;
        }
        last = p;
      }
      last = null; // 段间不连线
    }
    return buckets
      .filter((b) => b.dist > 0.05)
      .map((b) => ({
        km: b.km,
        partial: b.dist < 0.95,
        dist: b.dist,
        pace: b.sec > 0 ? b.sec / 60 / b.dist : null,
        asc: Math.round(b.asc),
      }));
  }

  function splitsPanel(t) {
    const sp = t._splits || (t._splits = computeSplits(t));
    if (!sp.length) return '';
    const maxPace = Math.max(...sp.map((x) => x.pace || 0), 1);
    const rows = sp
      .map((x) => {
        const w = Math.round(((x.pace || 0) / maxPace) * 100);
        const paceTxt = x.pace ? U.paceMinPerKm(x.pace * 60, 1) : '—';
        return `<div class="split">
      <span class="split__km num">${x.km}${x.partial ? '*' : ''}</span>
      <span class="split__bar"><i style="width:${w}%"></i></span>
      <span class="split__pace num">${paceTxt}<small>/km</small></span>
      <span class="split__asc num">+${x.asc} m</span>
    </div>`;
      })
      .join('');
    return `<div class="panel">
    <h2 class="panel__title">分段配速（每 1 km）</h2>
    ${rows}
    <p class="footnote">* 不足 1 km 的末段。配速用段内移动时间（剔除 >10 分钟休息）；条越长越慢。</p>
  </div>`;
  }

  function viewTrackDetail(id) {
    const t = tracks.find((x) => x.id === id);
    if (!t) return '<div class="wrap"><div class="empty">找不到这条轨迹</div></div>';

    const s = t.stats;
    const pace = U.paceMinPerKm(s.durationSec, s.distanceKm);
    const mv = s.movingSpeedKmh ? s.movingSpeedKmh.toFixed(2) : null;

    return `<div class="wrap">
  <div id="mapHost" class="detail__map" style="margin-top:16px"></div>

  <p class="footnote" id="mapHint">${
    t.kind === 'course'
      ? '这是赛事官方路线文件，没有时间戳，所以没有用时和配速。'
      : '轨迹坐标已在构建期做过 WGS-84 → GCJ-02 纠偏，与腾讯地图底图对齐。'
  }</p>

  <div class="panel">
    <h2 class="panel__title">${esc(t.name)}</h2>
    <div class="kv">
      <div><div class="kv__k">总距离</div><div class="kv__v">${s.distanceKm}<small>km</small></div></div>
      <div><div class="kv__k">累计爬升</div><div class="kv__v">${U.formatNumber(s.ascentM)}<small>m</small></div></div>
      <div><div class="kv__k">累计下降</div><div class="kv__v">${U.formatNumber(s.descentM)}<small>m</small></div></div>
      <div><div class="kv__k">海拔区间</div><div class="kv__v">${U.formatNumber(s.minEle)}–${U.formatNumber(
      s.maxEle,
    )}<small>m</small></div></div>
      ${
        s.durationSec
          ? `<div><div class="kv__k">用时</div><div class="kv__v">${U.formatSeconds(s.durationSec)}</div></div>
                ${mv ? `<div><div class="kv__k">移动时间</div><div class="kv__v">${U.formatSeconds(s.movingTimeSec)}</div></div>
                <div><div class="kv__k">移动速度</div><div class="kv__v">${mv} km/h</div></div>
                <div><div class="kv__k">休息</div><div class="kv__v">${U.formatSeconds(s.restTimeSec)}</div></div>` : ''}
             <div><div class="kv__k">平均配速</div><div class="kv__v">${pace || '—'}<small>/km</small></div></div>`
          : ''
      }
      <div><div class="kv__k">记录点数</div><div class="kv__v">${U.formatNumber(s.rawPoints)}<small>→ 发到浏览器 ${
      s.shownPoints
    }</small></div></div>
    </div>
    ${
      t.startTime
        ? `<p class="footnote">${U.formatDateTime(t.startTime)} 起 · ${U.formatDateTime(t.endTime)} 止</p>`
        : ''
    }
  </div>

  ${
    t.itra
      ? `<div class="panel">
    <h2 class="panel__title">ITRA · ${esc(t.itra.name)}</h2>
    <div class="kv">
      <div><div class="kv__k">ITRA 积分</div><div class="kv__v">${t.itra.points == null ? '—' : t.itra.points}</div></div>
      <div><div class="kv__k">表现指数</div><div class="kv__v">${t.itra.perf}</div></div>
      <div><div class="kv__k">完赛成绩</div><div class="kv__v">${t.itra.finishTime}</div></div>
      <div><div class="kv__k">等强配速</div><div class="kv__v">${t.itra.equivPace.replace('/km', '')}<small>/km</small></div></div>
      <div><div class="kv__k">平均配速</div><div class="kv__v">${t.itra.avgPace.replace('/km', '')}<small>/km</small></div></div>
      <div><div class="kv__k">总排名</div><div class="kv__v">${t.itra.overall}</div></div>
      <div><div class="kv__k">性别排名</div><div class="kv__v">${t.itra.gender}</div></div>
      <div><div class="kv__k">年龄组排名</div><div class="kv__v">${t.itra.ageRank}</div></div>
      <div><div class="kv__k">组别</div><div class="kv__v">${t.itra.category}</div></div>
      <div><div class="kv__k">山地指数</div><div class="kv__v">${t.itra.mountain}</div></div>
      <div><div class="kv__k">DNF</div><div class="kv__v">${t.itra.dnf}</div></div>
      <div><div class="kv__k">女子占比</div><div class="kv__v">${t.itra.femalePct}</div></div>
    </div>
    <p class="footnote">数据来自 ITRA（athlete 6845683）。等强配速是把距离和爬升一起折算后的
    等效路跑配速，不同赛道之间比这个数才公平；山地指数衡量赛道崎岖程度（0–12）。</p>
  </div>`
      : ''
  }

  ${splitsPanel(t)}

  <div class="panel">
    <h2 class="panel__title">海拔剖面</h2>
    <div class="profile-wrap" id="profileWrap">
      ${M.map.svgProfile(t.profile, { color: t.color })}
      <div class="profile-cursor" id="profCursor" hidden></div>
      <div class="profile-readout num" id="profReadout" hidden></div>
    </div>
    <p class="footnote">hover / 触摸拖动剖面或地图：光标与地图 marker 双向同步。</p>
  </div>

  <div class="panel" id="wxPanel" hidden>
    <div class="foldhead" data-wxfold="1">
      <h2 class="panel__title" style="margin:0">当日天气 <span class="t12 dim">Open-Meteo ERA5</span></h2>
      <span class="t12 dim" id="wxArrow">展开 ▾</span>
    </div>
    <div class="wx" id="wxBody" hidden></div>
    <p class="footnote">数据：Open-Meteo Historical Archive（非商业免费）；本地缓存 30 天。</p>
  </div>

  ${
    t.waypoints.length
      ? `<div class="panel">
    <h2 class="panel__title">补给 / 检查点（${t.waypoints.length}）</h2>
    <div class="waypoints">
      ${t.waypoints
        .map(
          (w, i) => `<div class="waypoint">
        <div class="waypoint__idx">${i + 1}</div>
        <div class="waypoint__name">${esc(w.name || '未命名航点')}</div>
        <span class="tag tag--neutral">${w.lat.toFixed(3)}, ${w.lng.toFixed(3)}</span>
      </div>`,
        )
        .join('')}
    </div>
  </div>`
      : ''
  }

  <div class="btnrow">
    <button class="btn" type="button" data-dlgpx="${esc(t.id)}">
      ${icon.download} 下载 GPX（原始精度 · ${U.formatNumber(s.rawPoints)} 点）
    </button>
    <a class="btn btn--ghost" href="${esc(s.gpx)}" download>精简版</a>
    <a class="btn btn--ghost" href="#/tracks">返回列表</a>
  </div>

  <p class="footnote">
    原始 ${U.formatNumber(s.rawPoints)} 个点已抽稀到 ${U.formatNumber(s.shownPoints)} 个点（容差 ${s.toleranceM} 米），
    **仅用于地图渲染**，肉眼看不出差别；下载的 GPX 由 track_raw 在浏览器现算重建，
    与入库几何逐点一致（含时间戳）。
    爬升先对海拔做 40 秒移动平均平滑、再按 ${s.eleThresholdM} 米死区累加；距离与海拔区间基于原始点。
  </p>
</div>`;
  }

  function mountTrackMap(id) {
    const t = tracks.find((x) => x.id === id);
    const host = document.getElementById('mapHost');
    if (!t || !host) return;
    mapRef = M.map.renderTrack(t, host);
    host.setAttribute('role', 'img');
    host.setAttribute('aria-label', `轨迹地图：${t.name}，${t.stats.distanceKm} 公里`);
    addMapExpandBtn(host);
  }

  /* ------------------------------------------------------------------ */
  /* 路由                                                                */
  /* ------------------------------------------------------------------ */

  const TABS = [
    { key: 'home', label: '概览', hash: '#/' },
    { key: 'flights', label: '飞行', hash: '#/flights' },
    { key: 'rail', label: '铁路', hash: '#/rail' },
    { key: 'tracks', label: '足迹', hash: '#/tracks' },
    { key: 'chronicles', label: '大事记', hash: '#/chronicles' },
  ];

  function currentRoute() {
    const hash = location.hash || '#/';
    const m = hash.match(/^#\/track\/(.+)$/);
    if (m) return { tab: 'tracks', trackId: decodeURIComponent(m[1]), detail: true };

    // 游历城市明细：概览的下钻页。tab 仍算 home（底栏高亮不变），
    // 但顶栏要显示返回、且不挂首页那张地图。
    const ym = hash.match(/^#\/year\/(\d{4})$/);
    if (ym) return { tab: 'home', sub: 'year', year: ym[1] };
    if (/^#\/cities\/?$/.test(hash)) return { tab: 'home', sub: 'cities' };

    // #/flights/map 这种深链：既是可收藏的入口，也让自动化截图能直达航迹图
    const mapView = /\/map$/.test(hash);
    const statsView = /\/stats$/.test(hash);
    const listView = /\/list$/.test(hash);
    if (hash.startsWith('#/flights')) {
      if (mapView) state.flightView = 'map';
      else if (statsView) state.flightView = 'stats';
      else if (listView) state.flightView = 'list';
      return { tab: 'flights' };
    }
    if (hash.startsWith('#/rail')) {
      if (mapView) state.railView = 'map';
      else if (statsView) state.railView = 'stats';
      else if (listView) state.railView = 'list';
      return { tab: 'rail' };
    }
    const cm = hash.match(/^#\/chronicle\/(.+)$/);
    if (cm) return { tab: 'chronicles', chronicleId: decodeURIComponent(cm[1]), detail: true };
    if (hash.startsWith('#/chronicles')) return { tab: 'chronicles' };
    if (hash.startsWith('#/tracks')) {
      if (statsView) state.trackView = 'stats';
      else if (listView) state.trackView = 'list';
      return { tab: 'tracks' };
    }
    return { tab: 'home' };
  }

  function renderTabs(active) {
    return TABS.map(
      (t) =>
        `<a class="tabbar__btn${t.key === active ? ' is-active' : ''}" href="${t.hash}"${
          t.key === active ? ' aria-current="page"' : ''
        }>
      ${tabIcon[t.key]}<span>${t.label}</span></a>`,
    ).join('');
  }

  /**
   * reason='keep' 表示「同一页内收窄/刷新结果」（搜索、chip、后台数据更新），
   * 保留滚动位置；其余（路由/tab/子视图切换、首渲）回顶部。
   * 修的是老 bug：搜索每敲一个字都 scrollTo(0)，滚到 2019 年再搜直接弹回页顶。
   */
  function render(reason, afterSwap) {
    const route = currentRoute();
    const view = document.getElementById('view');

    // 同页刷新（keep：SWR 数据更新 / 聚焦重取 / 筛选）且地图路由不变时，
    // 保留地图 DOM 与实例、不走 View Transitions——否则每次刷新都销毁重建
    // 地图（闪烁）并叠 VT 遮罩（连续刷新时遮罩拦截点击，tab 点不动）。
    const mapKey = route.detail
      ? 'track:' + route.trackId
      : route.tab === 'home' && !route.sub
        ? 'city'
        : route.tab === 'flights' && state.flightView === 'map'
          ? 'flights'
          : route.tab === 'rail' && state.railView === 'map'
            ? 'rail'
            : null;
    const sameMapKeep = reason === 'keep' && mapKey !== null && mapKey === lastMapKey;

    // M1：geo/raw/map 改懒加载——详情页先确保三者到位再画剖面/地图
    if (route.detail) {
      if (modFailed.detail) {
        view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">模块加载失败</h2><p class="footnote">geo/raw/map.js 没拉下来（可能断网）。</p><div class="btnrow"><button class="btn" data-retrymod="detail">重试</button></div></div></div>`;
        return;
      }
      const missing = ['geo', 'raw', 'map'].filter((n) => !(window.MYWORLD && window.MYWORLD[n]));
      if (missing.length) {
        view.innerHTML = skel(2);
        Promise.all(missing.map(ensureMod))
          .then(() => render('keep'))
          .catch(() => { modFailed.detail = true; render('keep'); });
        return;
      }
    }

    // 详情页先确保几何到位，否则地图/剖面/补给点列表画不出来
    if (route.detail) {
      const t0 = tracks.find((x) => x.id === route.trackId);
      if (t0 && !t0.paths) {
        if (t0._geoFailed) {
          view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">轨迹加载失败</h2><p class="footnote">网络不可用或接口出错，原始点没拉下来。</p><div class="btnrow"><button class="btn" data-retrygeo="${esc(t0.id)}">重试</button><a class="btn btn--ghost" href="#/tracks">返回列表</a></div></div></div>`;
          return;
        }
        view.innerHTML = skel(2);
        ensureGeometry(t0).then((ok) => {
          if (!ok) t0._geoFailed = true;
          render('keep');
        });
        return;
      }
    }

    // F8：统计/地图模块没到位时先占位，注入完再渲染（同几何的占位模式）
    if (!route.detail && route.tab !== 'chronicles') {
      const need =
        route.sub
          ? null
          : route.tab === 'home'
            ? 'routemap'
            : (route.tab === 'flights'
                ? state.flightView
                : route.tab === 'rail'
                  ? state.railView
                  : state.trackView) === 'stats'
              ? 'stats'
              : (route.tab === 'flights' ? state.flightView : route.tab === 'rail' ? state.railView : state.trackView) === 'map'
                ? 'routemap'
                : null;
      if (need && !(window.MYWORLD && window.MYWORLD[need])) {
        if (modFailed[need]) {
          view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">模块加载失败</h2><p class="footnote">${esc(need)}.js 没拉下来（可能断网）。</p><div class="btnrow"><button class="btn" data-retrymod="${esc(need)}">重试</button></div></div></div>`;
          return;
        }
        view.innerHTML = skel(2);
        ensureMod(need)
          .then(() => render('keep'))
          .catch(() => { modFailed[need] = true; render('keep'); });
        return;
      }
    }

    // 换页前先释放地图实例，否则每进一次详情就多留一个 WebGL context。
    // 同页刷新且地图不变时跳过销毁，配合 swap 里的 DOM 保留实现无闪烁刷新。
    if (!sameMapKeep) {
      if (mapRef) {
        M.map.destroy();
        mapRef = null;
      }
      // routemap 是懒加载模块：没进过地图页时它还不存在（直接开 #/rail/list 就会命中）
      if (M.routemap) M.routemap.destroy();
    }
    // 展开态的地图宿主随 innerHTML 一起销毁，body 上的锁滚动标志要手动清，
    // 否则换页后整页滚不动
    document.body.classList.remove('map-expanded');

    let html;
    if (route.detail && route.tab === 'chronicles') html = viewChronicleDetail(route.chronicleId);
    else if (route.detail) html = viewTrackDetail(route.trackId);
    else if (route.sub === 'cities') html = viewCities();
    else if (route.sub === 'year') html = viewYear(route.year);
    else if (route.tab === 'flights') html = viewFlights();
    else if (route.tab === 'rail') html = viewRail();
    else if (route.tab === 'tracks') html = viewTracks();
    else if (route.tab === 'chronicles') html = viewChronicles();
    else html = viewHome();

    // 补一个屏幕阅读器用的 h1：顶栏标题是 <p>（否则一页两个 h1），
    // 视图内部直接从 h2 起步，层级才不断档
    const pageTitle =
      route.sub === 'cities'
        ? '游历城市'
        : route.sub === 'year'
          ? `${route.year} 年度报告`
        : route.tab === 'chronicles' && route.detail
          ? (chronicles.find((x) => x.id === route.chronicleId) || {}).title || '大事记'
          : { home: M.site.title, flights: '航班记录', rail: '铁路行程', tracks: '徒步足迹', chronicles: '大事记' }[
              route.tab
            ];
    // R3：支持 View Transitions 时给切页一个交叉淡入；reduced-motion 或老浏览器直换
    const pageHtml = `<h1 class="sr-only">${esc(pageTitle)}</h1>` + html;
    const canVT =
      reason !== 'keep' &&
      typeof document.startViewTransition === 'function' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    // R3 修正：View Transitions 的回调是**异步**的（独立 task 里跑），
    // 所有「读新 DOM」的事必须进 swap——老写法在 startViewTransition() 后同步
    // 挂地图，那时 #cityMapHost/#mapHost 还不存在，mount 静默 return，
    // 表现为所有地图消失；搜索光标恢复同样拿到 null。
    const mountMaps = () => {
      if (route.detail) mountTrackMap(route.trackId);
      else if (route.tab === 'flights' && state.flightView === 'map') mountRouteMap('flights');
      else if (route.tab === 'rail' && state.railView === 'map') mountRouteMap('rail');
      else if (route.tab === 'home' && !route.sub) mountCityMap();
    };
    const swap = () => {
      let preserved = null;
      if (sameMapKeep) {
        preserved = view.querySelector('#cityMapHost, #tmapHost, #mapHost');
        if (preserved) preserved.remove();
      }
      view.innerHTML = pageHtml;
      if (preserved) {
        const slot = view.querySelector('#cityMapHost, #tmapHost, #mapHost');
        if (slot) slot.replaceWith(preserved);
        else mountMaps();
      } else {
        mountMaps();
      }
      if (reason !== 'keep') { view.setAttribute('tabindex', '-1'); view.focus({ preventScroll: true }); }
      if (afterSwap) afterSwap();
      if (route.detail) ensureWeather(tracks.find((x) => x.id === route.trackId));
      if (route.sub === 'year') drawYearCard(route.year);
    };
    lastMapKey = mapKey;
    if (canVT) {
      // 连续切页会让上一个 transition 被 skip，其 finished 以 AbortError reject，
      // 不接住就是控制台未捕获噪音
      document.startViewTransition(swap).finished.catch(() => {});
    } else swap();
    document.getElementById('tabs').innerHTML = renderTabs(route.tab);

    // 航迹图占满一屏，列表页那条「给底部标签栏留空间」的 padding 就多余了
    const mapMode =
      (route.tab === 'flights' && state.flightView === 'map') ||
      (route.tab === 'rail' && state.railView === 'map');
    view.classList.toggle('is-mapview', Boolean(mapMode));

    // 统计页是深色的，顶栏和内容区要一起换肤；tabbar 保持浅色作锚点
    const statsMode =
      !route.detail &&
      ((route.tab === 'flights' && state.flightView === 'stats') ||
        (route.tab === 'rail' && state.railView === 'stats') ||
        (route.tab === 'tracks' && state.trackView === 'stats'));
    view.classList.toggle('is-stats', Boolean(statsMode));
    const topbar = document.querySelector('.topbar');
    if (topbar) topbar.classList.toggle('is-stats', Boolean(statsMode));

    const title = pageTitle;
    document.getElementById('topTitle').textContent = title;
    // F4：浏览器标题跟随路由，多标签/书签/分享才分得清页面
    document.title =
      route.tab === 'chronicles' && route.detail
        ? `${pageTitle} · 大事记 · MyWorld`
        : route.detail || route.sub
          ? `${pageTitle} · MyWorld`
          : route.tab === 'home'
            ? 'MyWorld · 行程记录'
            : `${pageTitle} · MyWorld`;

    const back = document.getElementById('back');
    back.style.display = route.detail || route.sub ? 'flex' : 'none';

    if (reason !== 'keep') window.scrollTo({ top: 0, behavior: 'auto' });
    else saveFilters();
  }

  /* ------------------------------------------------------------------ */
  /* 数据导出（JSON / CSV）                                               */
  /* ------------------------------------------------------------------ */

  /** CSV 单元格转义：含逗号/引号/换行就包引号，内部引号翻倍 */
  function csvCell(v) {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function csvBlock(title, header, rows) {
    return [
      `# ${title}`,
      header.map(csvCell).join(','),
      ...rows.map((r) => r.map(csvCell).join(',')),
      '',
    ].join('\n');
  }

  function exportText(kind) {
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'json') {
      const payload = {
        site: M.site.title,
        generatedAt: new Date().toISOString(),
        note: 'flights/rail/railVoided 与 assets/data/*.js 的原始数组同构；tracks 只含统计与补给点，几何见 assets/data/tracks.js',
        flights: M.flights,
        rail: M.rail,
        railVoided: M.railVoided,
        tracks: tracks.map((t) => ({
          id: t.id, name: t.name, date: t.date, region: t.region,
          kind: t.kind, color: t.color, stats: t.stats, waypoints: t.waypoints,
          itra: t.itra,
        })),
      };
      return { name: `myworld-${stamp}.json`, mime: 'application/json', text: JSON.stringify(payload, null, 2) };
    }
    const text =
      csvBlock(
        '航班',
        ['序号','日期','航空公司','航班号','出发','到达','机型','注册号','计划起飞','计划到达','实际到达','舱位','座位','票价','晚点分钟','直线公里'],
        flights.map((f) => [
          f.id, f.dateRaw, f.airline, f.flightNo, f.from.raw, f.to.raw, f.aircraft, f.reg,
          f.std, f.sta, f.ata, f.cabinRaw || f.cabin, f.seat, f.price, f.delay,
          f.distanceKm == null ? '' : Math.round(f.distanceKm),
        ]),
      ) +
      csvBlock(
        '铁路',
        ['序号','日期','车次','出发站','到达站','出发城市','到达城市','座位','席别','直线公里','备注'],
        rails.map((r) => [
          r.id, r.dateRaw, r.train, r.from, r.to, r.fromCity, r.toCity, r.seat, r.seatKind,
          r.distanceKm == null ? '' : Math.round(r.distanceKm), r.note,
        ]),
      ) +
      csvBlock(
        '未成行原票',
        ['车次','出发站','到达站','日期','原因'],
        voided.map((v) => [v.train, v.from, v.to, v.dateRaw, v.reason]),
      );
    return { name: `myworld-${stamp}.csv`, mime: 'text/csv', text: '\uFEFF' + text };
  }

  /**
   * 下载 GPX = **原始精度**：浏览器从 track_raw 现算重建（含时间戳）。
   *
   * 为什么不再默认发精简版：gpx/ 里的精简 GPX 是静态站时代的体积妥协
   * （2.1 MB → 104 KB），而 Douglas-Peucker 只保证「原始点距抽稀折线 ≤ 容差」，
   * 不保发夹弯顶点与海拔起伏——2026-10 武功山那条实测距离 −1.9%、累计爬升
   * −2.2%、移动时长因点间隔变化而口径失真。track_raw 本身无损（1e-6 度 /
   * 0.1 m / 1 s），这里重建出的几何与入库逐点一致，不需要在库里存第二份。
   * 抽稀此后只承担两个职责：地图渲染 LOD、以及体积敏感时的备选下载。
   */
  async function downloadTrackGpx(t) {
    if (!t._rawParts) {
      const res = await fetch(`/api/tracks/${encodeURIComponent(t.id)}/raw`);
      if (!res.ok) throw new Error(`raw ${res.status}`);
      t._rawParts = (await res.json()).parts;
    }
    // needTime=true：导出要带时间戳；地图渲染那条路不需要时间，
    // 保持无时间解码以省掉上万次 Date 构造
    const segments = t._segs || (await M.raw.unpackParts(t._rawParts, { needTime: true }));
    const blob = new Blob([M.geo.writeGpx(t.name, segments)], {
      type: 'application/gpx+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t.id}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function downloadExport(kind) {
    const { name, mime, text } = exportText(kind);
    const blob = new Blob([text], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* ------------------------------------------------------------------ */
  /* 事件委托                                                            */
  /* ------------------------------------------------------------------ */

  document.addEventListener('click', (e) => {
    const tv = e.target.closest('[data-tview]');
    if (tv) {
      const [kind, mode] = tv.dataset.tview.split(':');
      if (kind === 'flights') state.flightView = mode;
      else if (kind === 'rail') state.railView = mode;
      else state.trackView = mode;
      render(); // 子视图切换 = 换页，回顶部
      return;
    }

    const pk = e.target.closest('[data-pack]');
    if (pk) {
      if (pk.dataset.pack === 'dl') downloadPack().catch(() => { const s2 = document.getElementById('packState'); if (s2) s2.textContent = '下载失败'; });
      else packDel().then(() => { offlinePack = null; const s2 = document.getElementById('packState'); if (s2) s2.textContent = '未下载'; });
      return;
    }
    if (e.target.closest('[data-install]') && deferredInstall) { deferredInstall.prompt(); deferredInstall = null; render('keep'); return; }
    if (e.target.closest('[data-dismissinstall]')) { installDismissed = true; render('keep'); return; }
    const yc = e.target.closest('[data-yearcard]');
    if (yc) {
      const c = document.getElementById('yearCard');
      const a = document.createElement('a');
      a.download = `myworld-${yc.dataset.yearcard}.png`;
      a.href = c.toDataURL('image/png');
      a.click();
      return;
    }

    const dist = e.target.closest('[data-dist]');
    if (dist) { state.distMode = dist.dataset.dist; render('keep'); return; }

    const chip = e.target.closest('[data-chip]');
    if (chip) {
      state[chip.dataset.chip] = chip.dataset.value;
      render('keep'); // 筛选是「同一页收窄结果」，保留滚动
      return;
    }

    const rg = e.target.closest('[data-retrygeo]');
    if (rg) { const t0 = tracks.find((x) => x.id === rg.dataset.retrygeo); if (t0) t0._geoFailed = false; render(); return; }
    const rm = e.target.closest('[data-retrymod]');
    if (rm) {
      const n = rm.dataset.retrymod;
      delete modFailed[n];
      if (n === 'detail') ['geo', 'raw', 'map'].forEach((x) => delete modLoading[x]);
      else delete modLoading[n];
      render(); return;
    }
    const cf = e.target.closest('[data-clearfilters]');
    if (cf) {
      state.flightQuery = state.railQuery = state.trackQuery = state.cityQuery = state.chronQuery = '';
      state.flightYear = state.railYear = 'all'; state.trackKind = 'all'; state.chronCat = 'all'; state.flightAirline = 'all';
      render('keep'); return;
    }

    const fold = e.target.closest('[data-fold]');
    if (fold) {
      const f = fold.closest('.fold');
      f.classList.toggle('is-open');
      fold.setAttribute('aria-expanded', String(f.classList.contains('is-open')));
      return;
    }

    const exp = e.target.closest('[data-export]');
    if (exp) {
      downloadExport(exp.dataset.export);
      return;
    }

    const dlg = e.target.closest('[data-dlgpx]');
    if (dlg) {
      const t = tracks.find((x) => x.id === dlg.dataset.dlgpx);
      if (!t) return;
      dlg.disabled = true;
      downloadTrackGpx(t)
        .catch(() => {
          // 断网 / raw 拉不到时退回精简版，至少有个文件
          if (t.stats && t.stats.gpx) location.href = t.stats.gpx;
        })
        .finally(() => {
          dlg.disabled = false;
        });
      return;
    }

    const trackBtn = e.target.closest('[data-track]');
    if (trackBtn) {
      location.hash = `#/track/${encodeURIComponent(trackBtn.dataset.track)}`;
      return;
    }

    if (e.target.closest('#back')) {
      history.back();
    }
  });

  // 搜索框：输入即过滤；重渲染后把焦点和光标还给输入框，否则每敲一个字就失焦。
  // IME（中文输入法）组字期间绝不能重渲染：input 事件里拿到的是还没上屏的
  // 拼音字母，这时候重建 DOM 会打断组字，把拼音原文当成搜索词留在框里
  // （表现为"输入中文出现拼音乱码"）。所以组字中只记录、不上屏，
  // 等 compositionend（候选词确认上屏）后再过滤一次。
  let imComposing = false;
  let searchTimer = null;

  /** 把输入框的当前值应用进筛选状态，并归还焦点与光标。 */
  function applySearchQuery(inp) {
    const caret = inp.selectionStart;
    state[inp.dataset.q] = inp.value;
    // 搜索保留滚动位置；光标恢复必须等 swap 完成（VT 路径下 DOM 是异步换的）
    render('keep', () => {
      const again = document.getElementById(inp.id);
      if (again) {
        again.focus();
        try { again.setSelectionRange(caret, caret); } catch (_) { /* 非文本输入忽略 */ }
      }
    });
  }

  document.addEventListener('compositionstart', (e) => {
    if (e.target.closest && e.target.closest('[data-q]')) imComposing = true;
  });

  document.addEventListener('compositionend', (e) => {
    const inp = e.target.closest && e.target.closest('[data-q]');
    if (!inp) return;
    imComposing = false;
    applySearchQuery(inp);
  });

  document.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-q]');
    if (!inp) return;
    // isComposing 覆盖标准实现，imComposing 兜底老 WebView
    if (imComposing || e.isComposing) return;
    // M8：非 IME 路径 120ms debounce，连打只重建少量次；compositionend 立即触发
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applySearchQuery(inp), 120);
  });

  // R5 紧凑密度：持久化到 localStorage，html[data-density] 驱动 CSS
  const DENSITY_KEY = 'myworld.density';
  function applyDensity(d) {
    document.documentElement.dataset.density = d;
    const b = document.getElementById('densityBtn');
    if (b) b.setAttribute('aria-pressed', String(d === 'compact'));
  }
  applyDensity(localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'cozy');
  const densityBtn = document.getElementById('densityBtn');
  if (densityBtn) {
    densityBtn.addEventListener('click', () => {
      const next = document.documentElement.dataset.density === 'compact' ? 'cozy' : 'compact';
      try {
        localStorage.setItem(DENSITY_KEY, next);
      } catch (_) { /* 隐私模式忽略 */ }
      applyDensity(next);
    });
  }

  // P2-3 历史天气：Open-Meteo ERA5，localStorage 缓存 30 天，失败静默隐藏
  const WX_ICON = { 0: '☀️', 1: '🌤', 2: '⛅', 3: '☁️', 45: '🌫', 48: '🌫', 51: '🌦', 53: '🌦', 55: '🌦', 61: '🌧', 63: '🌧', 65: '🌧', 71: '🌨', 73: '🌨', 75: '🌨', 80: '🌦', 81: '🌦', 82: '🌦', 95: '⛈', 96: '⛈', 99: '⛈' };
  function bjDate(iso) { return new Date(Date.parse(iso) + 8 * 3600 * 1000).toISOString().slice(0, 10); }
  async function ensureWeather(t) {
    const panel = document.getElementById('wxPanel');
    const body = document.getElementById('wxBody');
    if (!t || !panel || !body || !t.startTime) return;
    const lat = t.center.lat.toFixed(3);
    const lng = t.center.lng.toFixed(3);
    const d0 = bjDate(t.startTime);
    const d1 = bjDate(t.endTime || t.startTime);
    const key = `wx:${lat}:${lng}:${d0}:${d1}`;
    let data = null;
    try {
      const hit = JSON.parse(localStorage.getItem(key) || 'null');
      if (hit && Date.now() - hit.at < 30 * 86400 * 1000) data = hit.d;
    } catch (_) { /* 缓存坏了就重拉 */ }
    if (!data) {
      try {
        const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&start_date=${d0}&end_date=${d1}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weathercode&timezone=Asia%2FShanghai`;
        const res = await fetch(url);
        if (!res.ok) return;
        data = await res.json();
        try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), d: data })); } catch (_) { /* 配额满忽略 */ }
      } catch (_) { return; }
    }
    const dd = data && data.daily;
    if (!dd || !dd.time || !dd.time.length) return;
    body.innerHTML = dd.time
      .map((d, i) => `<div class="wx__day">
        <div class="wx__d">${d.slice(5)}</div>
        <div class="wx__t num">${Math.round(dd.temperature_2m_max[i])}° / ${Math.round(dd.temperature_2m_min[i])}°</div>
        <div class="wx__m">${WX_ICON[dd.weathercode[i]] || '🌡'} · 降水 ${dd.precipitation_sum[i] == null ? '—' : dd.precipitation_sum[i]} mm</div>
      </div>`)
      .join('');
    panel.hidden = false;
  }
  document.addEventListener('click', (e) => {
    const fh = e.target.closest('[data-wxfold]');
    if (!fh) return;
    const body = document.getElementById('wxBody');
    const open = !body.hidden;
    body.hidden = open;
    document.getElementById('wxArrow').textContent = open ? '展开 ▾' : '收起 ▴';
  });

  // P2-2：剖面↔地图双向光标（rAF 节流，避免每 mousemove 重绘）
  let cursorRaf = null;
  function setProfileCursor(frac) {
    const route = currentRoute();
    if (!route.detail) return;
    const t = tracks.find((x) => x.id === route.trackId);
    const cur = document.getElementById('profCursor');
    const ro = document.getElementById('profReadout');
    if (!t || !cur || !ro || !t.profile || !t.profile.length) return;
    frac = Math.max(0, Math.min(1, frac));
    const maxKm = t.profile[t.profile.length - 1][0] || 1;
    const km = frac * maxKm;
    let ele = t.profile[0][1];
    for (let i = 1; i < t.profile.length; i++) {
      if (t.profile[i][0] >= km) {
        const [k0, e0] = t.profile[i - 1];
        const [k1, e1] = t.profile[i];
        ele = k1 === k0 ? e1 : e0 + (e1 - e0) * ((km - k0) / (k1 - k0));
        break;
      }
      ele = t.profile[i][1];
    }
    cur.hidden = false;
    ro.hidden = false;
    cur.style.left = frac * 100 + '%';
    ro.style.left = frac * 100 + '%';
    ro.textContent = km.toFixed(1) + ' km · ' + Math.round(ele) + ' m';
    if (mapRef && mapRef.setCursor) mapRef.setCursor(frac);
  }
  document.addEventListener('pointerleave', (e) => {
    if (e.target.closest && (e.target.closest('#profileWrap') || e.target.closest('#mapHost'))) {
      const c = document.getElementById('profCursor'); const r = document.getElementById('profReadout');
      if (c) c.hidden = true; if (r) r.hidden = true;
    }
  }, true);
  // M5：vtoggle 方向键导航（roving tabindex）
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const btn = e.target.closest && e.target.closest('.vtoggle__btn');
    if (!btn) return;
    const sibs = Array.from(btn.parentElement.querySelectorAll('.vtoggle__btn'));
    const i = sibs.indexOf(btn);
    const nxt = sibs[(i + (e.key === 'ArrowRight' ? 1 : sibs.length - 1)) % sibs.length];
    nxt.focus();
    nxt.click();
    e.preventDefault();
  });

  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest && (e.target.closest('#profileWrap') || e.target.closest('#mapHost'));
    if (!el) return;
    const r = el.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    if (cursorRaf) cancelAnimationFrame(cursorRaf);
    cursorRaf = requestAnimationFrame(() => setProfileCursor(frac));
  });

  window.addEventListener('hashchange', render);

  // F10：断网/上线切换提示（与 F2 横幅复用）
  window.addEventListener('offline', () => setNetBar());
  window.addEventListener('online', () => {
    // 上线后主动重取一次，成功则撤横幅
    loadRemote().then((ok) => {
      if (ok) {
        initDatas();
        render('keep');
      }
      setNetBar();
    });
  });

  // F3：回到页面时若距上次拉取 >60s 则静默重取（你刚上传完切回来能立刻看到）
  function refetchIfStale() {
    if (!lastFetchAt || Date.now() - lastFetchAt < 60000) return;
    loadRemote().then((ok) => {
      if (ok) {
        initDatas();
        render('keep');
      }
      setNetBar();
    });
  }
  window.addEventListener('focus', refetchIfStale);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refetchIfStale();
  });

  // F3：SW 后台再验证发现数据变了 / 只有缓存可用时通知页面
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const d = e.data || {};
      if (d.type === 'api-cache') {
        dataState = 'stale';
        setNetBar();
      } else if (d.type === 'api-updated') {
        loadRemote().then((ok) => {
          if (ok) {
            initDatas();
            dataState = navigator.onLine === false ? 'stale' : 'ok';
            setNetBar();
            render('keep');
          }
        });
      }
    });
  }

  // M6：筛选状态 sessionStorage 持久化，刷新/回退不丢
  const FILTER_KEY = 'myworld.filters';
  const FILTER_FIELDS = ['flightQuery', 'railQuery', 'trackQuery', 'cityQuery', 'chronQuery', 'flightYear', 'railYear', 'trackKind', 'chronCat', 'flightAirline', 'distMode'];
  function saveFilters() {
    try {
      const o = {};
      for (const k of FILTER_FIELDS) o[k] = state[k];
      sessionStorage.setItem(FILTER_KEY, JSON.stringify(o));
    } catch (_) { /* 隐私模式忽略 */ }
  }
  function restoreFilters() {
    try {
      const o = JSON.parse(sessionStorage.getItem(FILTER_KEY) || 'null');
      if (o) for (const k of FILTER_FIELDS) if (o[k] != null) state[k] = o[k];
    } catch (_) { /* 坏了忽略 */ }
  }

  async function boot() {
    const el = document.getElementById('boot');
    if (el) el.innerHTML = skel(3);
    try {
      restoreFilters();
      const ok = await loadRemote();
      if (!ok) await loadPack();
      initDatas();
      render();
      if (el && el.parentNode) el.remove();
      setNetBar();
    } catch (err) {
      console.error(err);
      if (el) {
        el.innerHTML =
          '<div style="max-width:420px;margin:0 auto">' +
          '<b style="color:#e5484d">页面渲染出错</b>' +
          '<div style="margin-top:8px;font-size:13px">' +
          esc(String((err && err.message) || err)) +
          '</div></div>';
      }
    }
  }

  boot();

  // 离线缓存：只在 http(s) 下注册；file:// 双击预览没有 SW 也完全不受影响
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {
      /* 托管环境不让注册就算了，站本身不依赖它 */
    });
  }
})();
