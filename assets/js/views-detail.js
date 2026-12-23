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
  function computeSplits(t) {
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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
  const { flights, rails, voided, tracks, chronicles, overview, flightYears, railYears, airlineNames, state, dataState, lastFetchAt, mapRef, lastMapKey, offlinePack, deferredInstall, installDismissed, esc, U, grouped, chipButtons, viewToggle, statsPage, skel, icon, KIND_TAG, flightCard, railCard, tripCard, esc0, shortStation, flightStats, railStats, routeMapView, mountCityMap, mountRouteMap, mountTrackMap, addMapExpandBtn, toggleMapExpand } = A;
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

  V.detail = { computeSplits, splitsPanel, viewTrackDetail };
})();
