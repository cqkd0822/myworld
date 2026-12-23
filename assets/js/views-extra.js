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
  function yearData(year) {
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
    const v = String(at || '');
    return v.length >= 7 ? v.slice(5) : '—';
  }

  /** 受限 Markdown：先转义再只放行 段落/粗体/斜体/链接(http)/无序列表/引用。 */
  function mdInline(raw) {
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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

  V.extra = { yearData, viewYear, drawYearCard, viewChronicles, viewChronicleDetail };
})();
