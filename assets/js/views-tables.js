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
  function viewFlights() {
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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

  V.tables = { viewFlights, viewRail, viewTracks };
})();
