/**
 * [INPUT]: 依赖 core.js 的 window.MYWORLD.app 与 views-*.js 的 window.MYWORLD.views。
 * [OUTPUT]: 路由/渲染/事件委托/启动；零构建，script 顺序即依赖。
 * [POS]: M2 拆分后的编排层；跨模块一律经 A.* / M.views.*。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
(function () {
  const M = window.MYWORLD || {};
  const A = M.app;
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
      if (mapView) A.state.flightView = 'map';
      else if (statsView) A.state.flightView = 'stats';
      else if (listView) A.state.flightView = 'list';
      return { tab: 'flights' };
    }
    if (hash.startsWith('#/rail')) {
      if (mapView) A.state.railView = 'map';
      else if (statsView) A.state.railView = 'stats';
      else if (listView) A.state.railView = 'list';
      return { tab: 'rail' };
    }
    const cm = hash.match(/^#\/chronicle\/(.+)$/);
    if (cm) return { tab: 'chronicles', chronicleId: decodeURIComponent(cm[1]), detail: true };
    if (hash.startsWith('#/chronicles')) return { tab: 'chronicles' };
    if (hash.startsWith('#/tracks')) {
      if (statsView) A.state.trackView = 'stats';
      else if (listView) A.state.trackView = 'list';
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
        : route.tab === 'flights' && A.state.flightView === 'map'
          ? 'flights'
          : route.tab === 'rail' && A.state.railView === 'map'
            ? 'rail'
            : null;
    const sameMapKeep = reason === 'keep' && mapKey !== null && mapKey === A.lastMapKey;

    // M1：geo/raw/map 改懒加载——详情页先确保三者到位再画剖面/地图
    if (route.detail) {
      if (A.modFailed.detail) {
        view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">模块加载失败</h2><p class="footnote">geo/raw/map.js 没拉下来（可能断网）。</p><div class="btnrow"><button class="btn" data-retrymod="detail">重试</button></div></div></div>`;
        return;
      }
      const missing = ['geo', 'raw', 'map'].filter((n) => !(window.MYWORLD && window.MYWORLD[n]));
      if (missing.length) {
        view.innerHTML = A.skel(2);
        Promise.all(missing.map(A.ensureMod))
          .then(() => render('keep'))
          .catch(() => { A.modFailed.detail = true; render('keep'); });
        return;
      }
    }

    // 详情页先确保几何到位，否则地图/剖面/补给点列表画不出来
    if (route.detail) {
      const t0 = A.tracks.find((x) => x.id === route.trackId);
      if (t0 && !t0.paths) {
        if (t0._geoFailed) {
          view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">轨迹加载失败</h2><p class="footnote">网络不可用或接口出错，原始点没拉下来。</p><div class="btnrow"><button class="btn" data-retrygeo="${A.esc(t0.id)}">重试</button><a class="btn btn--ghost" href="#/tracks">返回列表</a></div></div></div>`;
          return;
        }
        view.innerHTML = A.skel(2);
        A.ensureGeometry(t0).then((ok) => {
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
                ? A.state.flightView
                : route.tab === 'rail'
                  ? A.state.railView
                  : A.state.trackView) === 'stats'
              ? 'stats'
              : (route.tab === 'flights' ? A.state.flightView : route.tab === 'rail' ? A.state.railView : A.state.trackView) === 'map'
                ? 'routemap'
                : null;
      if (need && !(window.MYWORLD && window.MYWORLD[need])) {
        if (A.modFailed[need]) {
          view.innerHTML = `<div class="wrap"><div class="panel"><h2 class="panel__title">模块加载失败</h2><p class="footnote">${A.esc(need)}.js 没拉下来（可能断网）。</p><div class="btnrow"><button class="btn" data-retrymod="${A.esc(need)}">重试</button></div></div></div>`;
          return;
        }
        view.innerHTML = A.skel(2);
        A.ensureMod(need)
          .then(() => render('keep'))
          .catch(() => { A.modFailed[need] = true; render('keep'); });
        return;
      }
    }

    // 换页前先释放地图实例，否则每进一次详情就多留一个 WebGL context。
    // 同页刷新且地图不变时跳过销毁，配合 swap 里的 DOM 保留实现无闪烁刷新。
    if (!sameMapKeep) {
      if (A.mapRef) {
        M.map.destroy();
        A.mapRef = null;
      }
      // routemap 是懒加载模块：没进过地图页时它还不存在（直接开 #/rail/list 就会命中）
      if (M.routemap) M.routemap.destroy();
    }
    // 展开态的地图宿主随 innerHTML 一起销毁，body 上的锁滚动标志要手动清，
    // 否则换页后整页滚不动
    document.body.classList.remove('map-expanded');

    let html;
    if (route.detail && route.tab === 'chronicles') html = M.views.extra.viewChronicleDetail(route.chronicleId);
    else if (route.detail) html = M.views.detail.viewTrackDetail(route.trackId);
    else if (route.sub === 'cities') html = M.views.home.viewCities();
    else if (route.sub === 'year') html = M.views.extra.viewYear(route.year);
    else if (route.tab === 'flights') html = M.views.tables.viewFlights();
    else if (route.tab === 'rail') html = M.views.tables.viewRail();
    else if (route.tab === 'tracks') html = M.views.tables.viewTracks();
    else if (route.tab === 'chronicles') html = M.views.extra.viewChronicles();
    else html = M.views.home.viewHome();

    // 补一个屏幕阅读器用的 h1：顶栏标题是 <p>（否则一页两个 h1），
    // 视图内部直接从 h2 起步，层级才不断档
    const pageTitle =
      route.sub === 'cities'
        ? '游历城市'
        : route.sub === 'year'
          ? `${route.year} 年度报告`
        : route.tab === 'chronicles' && route.detail
          ? (A.chronicles.find((x) => x.id === route.chronicleId) || {}).title || '大事记'
          : { home: M.site.title, flights: '航班记录', rail: '铁路行程', tracks: '徒步足迹', chronicles: '大事记' }[
              route.tab
            ];
    // R3：支持 View Transitions 时给切页一个交叉淡入；reduced-motion 或老浏览器直换
    const pageHtml = `<h1 class="sr-only">${A.esc(pageTitle)}</h1>` + html;
    const canVT =
      reason !== 'keep' &&
      typeof document.startViewTransition === 'function' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
    // R3 修正：View Transitions 的回调是**异步**的（独立 task 里跑），
    // 所有「读新 DOM」的事必须进 swap——老写法在 startViewTransition() 后同步
    // 挂地图，那时 #cityMapHost/#mapHost 还不存在，mount 静默 return，
    // 表现为所有地图消失；搜索光标恢复同样拿到 null。
    const mountMaps = () => {
      if (route.detail) A.mountTrackMap(route.trackId);
      else if (route.tab === 'flights' && A.state.flightView === 'map') A.mountRouteMap('flights');
      else if (route.tab === 'rail' && A.state.railView === 'map') A.mountRouteMap('rail');
      else if (route.tab === 'home' && !route.sub) A.mountCityMap();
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
      if (route.detail) ensureWeather(A.tracks.find((x) => x.id === route.trackId));
      if (route.sub === 'year') M.views.extra.drawYearCard(route.year);
    };
    A.lastMapKey = mapKey;
    if (canVT) {
      // 连续切页会让上一个 transition 被 skip，其 finished 以 AbortError reject，
      // 不接住就是控制台未捕获噪音
      document.startViewTransition(swap).finished.catch(() => {});
    } else swap();
    document.getElementById('tabs').innerHTML = renderTabs(route.tab);

    // 航迹图占满一屏，列表页那条「给底部标签栏留空间」的 padding 就多余了
    const mapMode =
      (route.tab === 'flights' && A.state.flightView === 'map') ||
      (route.tab === 'rail' && A.state.railView === 'map');
    view.classList.toggle('is-mapview', Boolean(mapMode));

    // 统计页是深色的，顶栏和内容区要一起换肤；tabbar 保持浅色作锚点
    const statsMode =
      !route.detail &&
      ((route.tab === 'flights' && A.state.flightView === 'stats') ||
        (route.tab === 'rail' && A.state.railView === 'stats') ||
        (route.tab === 'tracks' && A.state.trackView === 'stats'));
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
      const res = await fetch(`/api/A.tracks/${encodeURIComponent(t.id)}/raw`);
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
      if (kind === 'flights') A.state.flightView = mode;
      else if (kind === 'rail') A.state.railView = mode;
      else A.state.trackView = mode;
      render(); // 子视图切换 = 换页，回顶部
      return;
    }

    const pk = e.target.closest('[data-pack]');
    if (pk) {
      if (pk.dataset.pack === 'dl') A.downloadPack().catch(() => { const s2 = document.getElementById('packState'); if (s2) s2.textContent = '下载失败'; });
      else A.packDel().then(() => { A.offlinePack = null; const s2 = document.getElementById('packState'); if (s2) s2.textContent = '未下载'; });
      return;
    }
    if (e.target.closest('[data-install]') && A.deferredInstall) { A.deferredInstall.prompt(); A.deferredInstall = null; render('keep'); return; }
    if (e.target.closest('[data-dismissinstall]')) { A.installDismissed = true; render('keep'); return; }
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
    if (dist) { A.state.distMode = dist.dataset.dist; render('keep'); return; }

    const chip = e.target.closest('[data-chip]');
    if (chip) {
      A.state[chip.dataset.chip] = chip.dataset.value;
      render('keep'); // 筛选是「同一页收窄结果」，保留滚动
      return;
    }

    const rg = e.target.closest('[data-retrygeo]');
    if (rg) { const t0 = tracks.find((x) => x.id === rg.dataset.retrygeo); if (t0) t0._geoFailed = false; render(); return; }
    const rm = e.target.closest('[data-retrymod]');
    if (rm) {
      const n = rm.dataset.retrymod;
      delete A.modFailed[n];
      if (n === 'detail') ['geo', 'raw', 'map'].forEach((x) => delete A.modLoading[x]);
      else delete A.modLoading[n];
      render(); return;
    }
    const cf = e.target.closest('[data-clearfilters]');
    if (cf) {
      A.state.flightQuery = A.state.railQuery = A.state.trackQuery = A.state.cityQuery = A.state.chronQuery = '';
      A.state.flightYear = A.state.railYear = 'all'; A.state.trackKind = 'all'; A.state.chronCat = 'all'; A.state.flightAirline = 'all';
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
    A.state[inp.dataset.q] = inp.value;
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
    const t = A.tracks.find((x) => x.id === route.trackId);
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
    if (A.mapRef && A.mapRef.setCursor) A.mapRef.setCursor(frac);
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
  window.addEventListener('offline', () => A.setNetBar());
  window.addEventListener('online', () => {
    // 上线后主动重取一次，成功则撤横幅
    A.loadRemote().then((ok) => {
      if (ok) {
        A.initDatas();
        render('keep');
      }
      A.setNetBar();
    });
  });

  // F3：回到页面时若距上次拉取 >60s 则静默重取（你刚上传完切回来能立刻看到）
  function refetchIfStale() {
    if (!A.lastFetchAt || Date.now() - A.lastFetchAt < 60000) return;
    A.loadRemote().then((ok) => {
      if (ok) {
        A.initDatas();
        render('keep');
      }
      A.setNetBar();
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
        A.dataState = 'stale';
        A.setNetBar();
      } else if (d.type === 'api-updated') {
        A.loadRemote().then((ok) => {
          if (ok) {
            A.initDatas();
            A.dataState = navigator.onLine === false ? 'stale' : 'ok';
            A.setNetBar();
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
      for (const k of FILTER_FIELDS) o[k] = A.state[k];
      sessionStorage.setItem(FILTER_KEY, JSON.stringify(o));
    } catch (_) { /* 隐私模式忽略 */ }
  }
  function restoreFilters() {
    try {
      const o = JSON.parse(sessionStorage.getItem(FILTER_KEY) || 'null');
      if (o) for (const k of FILTER_FIELDS) if (o[k] != null) A.state[k] = o[k];
    } catch (_) { /* 坏了忽略 */ }
  }

  async function boot() {
    const el = document.getElementById('boot');
    if (el) el.innerHTML = A.skel(3);
    try {
      restoreFilters();
      const ok = await A.loadRemote();
      if (!ok) await A.loadPack();
      A.initDatas();
      render();
      if (el && el.parentNode) el.remove();
      A.setNetBar();
    } catch (err) {
      console.error(err);
      if (el) {
        el.innerHTML =
          '<div style="max-width:420px;margin:0 auto">' +
          '<b style="color:#e5484d">页面渲染出错</b>' +
          '<div style="margin-top:8px;font-size:13px">' +
          A.esc(String((err && err.message) || err)) +
          '</div></div>';
      }
    }
  }

  boot();
})();
