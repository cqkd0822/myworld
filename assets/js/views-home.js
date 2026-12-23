/**
 * [INPUT]: 依赖 core.js 暴露的 window.MYWORLD.app 共享上下文（数据/getter/helper）。
 * [OUTPUT]: 视图函数挂到 window.MYWORLD.views.*，供 app.js 路由调用。
 * [POS]: 零构建拆分视图层；每次调用解构 A 取最新数据，避免闭包陈旧引用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
(function () {
  const M = (window.MYWORLD = window.MYWORLD || {});
  const A = M.app;
  const U = M.util;
  const esc = U.escapeHtml;
  const V = (M.views = M.views || {});
  function viewCities() {
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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

  V.home = { viewCities, viewHome };
})();
