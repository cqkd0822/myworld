/**
 * [INPUT]: 依赖 data-utils/airports/site（window.MYWORLD.util 等）。
 * [OUTPUT]: window.MYWORLD.app 共享上下文（数据 getter/helper/mounts/离线/导出）。
 * [POS]: M2 拆分核心层；views 与 app 经 A 访问，避免跨文件闭包。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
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
  // 职责边界（决策）：离线包 = 用户显式下载的全量长期离线（IndexedDB），与 SW 短缓存互不干涉。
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

  let mapRef = null;
  let lastMapKey = null;

  /** 按累计距离每 1 km 切段：配速（移动时间/距离）、爬升。末段不足 1 km 标 partial。 */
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

  // M2：共享上下文暴露给 views / app。数据用 getter 保证读到最新；可变标量用 accessor。
  const A = (M.app = {
    get flights() { return flights; }, get rails() { return rails; }, get voided() { return voided; },
    get tracks() { return tracks; }, get chronicles() { return chronicles; }, get overview() { return overview; },
    get flightYears() { return flightYears; }, get railYears() { return railYears; }, get airlineNames() { return airlineNames; },
    get dataState() { return dataState; }, set dataState(v) { dataState = v; },
    get lastFetchAt() { return lastFetchAt; }, set lastFetchAt(v) { lastFetchAt = v; },
    get mapRef() { return mapRef; }, set mapRef(v) { mapRef = v; },
    get lastMapKey() { return lastMapKey; }, set lastMapKey(v) { lastMapKey = v; },
    get offlinePack() { return offlinePack; }, set offlinePack(v) { offlinePack = v; },
    get deferredInstall() { return deferredInstall; }, set deferredInstall(v) { deferredInstall = v; },
    get installDismissed() { return installDismissed; }, set installDismissed(v) { installDismissed = v; },
    state, U, esc, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG,
    flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView,
    mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand,
    ensureMod, ensureGeometry, modLoading, modFailed, loadRemote, loadPack, downloadPack, packDel,
    setNetBar, initDatas,
    assetV,
  });
})();
