<!--
  L3 File Header Contract
  [INPUT]: depends on the measured code in index.html / assets/js/*.js / assets/css/style.css / sw.js / manifest.webmanifest and the rules in alignment-spec.md.
  [OUTPUT]: provides the frontend problem list (with file:line evidence), prioritized improvement plan and non-goals.
  [POS]: read-only audit deliverable of docs/design; it judges production code but changes none. Implementation happens in separate commits.
  [PROTOCOL]: Update this header on change, then check AGENTS.md
-->

# 前端调研审计 · 问题清单与迭代方向

> 状态：**只读调研**（2026-12-21 快照）。不改任何生产代码。
> 行号为快照时点值；P2 功能正在并行落地，行号可能漂移，以函数名/选择器名为准。
> 配套规格：[alignment-spec.md](alignment-spec.md)（R1–R5 已落地）；[PRD 03](../prd/frontend.md)（F1–F10 已落地）；[PRD 05](../prd/p2-experience.md)（P2 进行中）。
> 本审计不重复 PRD 03/05 已规划项，只找**它们之后新产生的债**与**尚未覆盖的盲区**。

## 1. 现状摘要

架构：单 Worker 静态站 + hash 路由 SPA；7 个 `<script defer>` 顺序加载；stats/routemap 按需注入（`ensureMod`）；View Transitions 换页（keep 刷新跳过 VT 并保留地图 DOM）；SW 对 `/api/*` 走 SWR + ETag 304；腾讯 GL 按需注入、换页销毁、离线 SVG 兜底。这套骨架是健康的，**不建议推翻**。

实测体积（gzip，2026-12-21）：

| 资源 | raw | gzip | 首屏是否必需 |
|---|---|---|---|
| app.js | 81.5 KB | **26.6 KB** | 是（PRD 03 时 17.1 KB，已 +55%） |
| data-utils.js | 22.7 KB | 8.1 KB | 是 |
| geo.js | 20.1 KB | 7.8 KB | **否**（仅轨迹详情/下载） |
| map.js | 15.2 KB | 5.7 KB | **否**（详情剖面 + routemap 依赖） |
| raw.js | 6.9 KB | 3.2 KB | **否**（仅轨迹几何解码） |
| stats.js / routemap.js | 27.3 / 31.8 KB | 9.7 / 10.1 KB | 已按需 ✅ |
| style.css | 60.1 KB | **15.0 KB** | 是（PRD 03 时 9.7 KB，已 +55%） |
| 首屏合计（JS+CSS+HTML） | — | **≈72 KB** | PRD 03 时 ≈55 KB |

结论：零构建哲学依然成立，但「单文件 app.js + 单文件 CSS」已开始发胖（app.js 2040 行，超 AGENTS.md 800 行红线 2.5 倍），且 R1 对齐系统在**统计页、大事记、城市明细**三个后加区域出现系统性漂移。下面按维度列问题。

严重度：**P0 = 功能性缺陷（必修）**；P1 = 体验/质量债（值得修）；P2 = 锦上添花。

## 2. 问题清单

### 2.1 健壮性缺陷（本轮最该修的一组）

**A1 · P0 · `#/cities` 视图丢失 `.wrap`，搜索条横向溢出**
- 证据：`viewCities()` 的 return 直接是 `<div class="controls">…`（app.js:705），没有 `.wrap` 包裹；对比 `viewHome()` 有 `<div class="wrap">`（app.js:786）。`.controls` 带 `margin: 0 calc(-1 * var(--e1))`（style.css:2405 附近），失去 wrap 的 16px padding 互逆后，搜索行向屏幕外各探出 16px；`.citysum`/`.citylist` 贴屏幕边，桌面也没有 680/1040 列约束。
- 影响：城市明细页手机两侧裁切、桌面满屏铺排，E1 边线全失。
- 改法：return 外包一层 `<div class="wrap">`。验收：`#/cities` 手机/1440 截图边缘落 E1，搜索条完整可见。工作量 10 min。

**A2 · P0 · 轨迹几何拉取失败 = 无限骨架重试循环**
- 证据：render() 详情分支 `if (t0 && !t0.paths) { view.innerHTML = skel(2); ensureGeometry(t0).then(() => render('keep')); return; }`（app.js:1554-1558）；`ensureGeometry` 失败 catch 后 return false（app.js:196-198），不置任何失败标志。于是 render→fetch 失败→render→再 fetch，**死循环**，无错误屏、无退避。断网点详情必现。
- 改法：给 track 记 `_geoFailed`，失败时渲染错误面板 + 重试按钮（复用 netbar 的文案风格）；或至少指数退避 + 3 次上限。验收：DevTools offline 点详情 → 一次失败后出错误面板，不再发请求。工作量 0.5 h。

**A3 · P1 · 懒加载模块失败 = 永久骨架，无提示**
- 证据：`ensureMod(need).then(() => render('keep'))` 无 `.catch`（app.js:1579-1581）；`ensureMod` 的 `s.onerror` reject（app.js:88-92）。首访断网进统计页 → 骨架转到天荒地老，控制台一条未捕获 rejection。
- 改法：catch 后渲染「模块加载失败 + 重试」面板（重试清 `modLoading[name]`）。验收：block stats.js 请求 → 出错误面板而非永久骨架。工作量 0.5 h。

**A4 · P1 · netbar 横幅丢了基类，样式全废**
- 证据：`el.className = msg[0]`（app.js:166）只赋 `netbar--bad`/`netbar--warn`；基类 `.netbar` 的 flex/padding/font-size/border（style.css:2378-2387）永远不生效。F2/F10 辛苦做的状态横幅实际是裸 div。另：无 `role="status"`/`alert`，读屏不播报。
- 改法：`el.className = 'netbar ' + msg[0]`；failed 用 `role="alert"`、stale 用 `role="status"`。验收：断网打开 → 琥珀条有 padding 与按钮排版。工作量 5 min。

**A5 · P1 · 紧凑密度下吸顶偏移失配**
- 证据：`--ctl-h: 97px` 写死（style.css:45），year-head `top: calc(topbar + --ctl-h)`（style.css:240-242）；但 compact 档 search 36 / chip 28 / gap 4（style.css:2875-2876、2874），控制簇实高 ≈77px。compact 下年份头吸顶位置比控制簇低 20px，滚动时露出一条「内容从缝里穿过」的带。
- 改法：`[data-density="compact"] { --ctl-h: 77px }`（或 JS 实测控制簇高度写 CSS 变量，一劳永逸）。验收：compact 档长列表滚动，year-head 紧贴控制簇下沿。工作量 15 min。

**A6 · P2 · 管理页两处小缺陷**
- 证据：chronicle-admin.html:33 的 `href="#/chronicles"` 只改管理页自己的 hash，不会跳回主站；:14 引 style.css 不带 `?v=`，与 bump-cache 体系脱节（改样式后管理页吃旧缓存）。
- 改法：链接改 `index.html#/chronicles`；stylesheet 加版本参数（或管理页声明 no-cache）。工作量 10 min。

**A7 · P2 · 注释与实现漂移 + 重复解码**
- 证据：ensureGeometry 现在恒 `needTime: true`（app.js:186），但下载路径注释仍写「地图渲染那条路不需要时间」（app.js:1770-1773）；下载时 `_segs` 已含时间戳却又 `unpackParts` 一遍（app.js:1774）。
- 改法：下载直接复用 `t._segs`；更新注释。工作量 15 min。

### 2.2 性能

**B1 · P1 · 首屏为「只看列表」的用户多付 16.7 KB gz**
- 证据：index.html:73-79  eager 加载 geo.js(7.8)+raw.js(3.2)+map.js(5.7)；三者只服务轨迹详情与地图页（map.js 另被 routemap 依赖）。F8 已把 stats/routemap 按需化，同一手法可再推一层。
- 改法：geo/raw/map 改 `ensureMod` 注入；依赖链 routemap→map、detail→geo+raw+map 在 ensureMod 里声明（`ensureMod('routemap')` 先 await `ensureMod('map')`）。首屏 JS 从 ≈55 KB gz 降到 ≈38 KB gz。验收：首访列表页 Network 不出现 geo/raw/map；进详情功能不变。工作量 2 h（含依赖链与回归）。

**B2 · P1 · app.js 2040 行单文件，超红线 2.5 倍**
- 证据：wc -l = 2040（AGENTS.md 约束 ≤800）；路由/视图/导出/事件/密度/P2 光标全在一个 IIFE。CSS 同病（2965 行）。
- 改法：**不引构建**。按现有「普通 script + window.MYWORLD」范式拆：`views/home.js`、`views/tables.js`（flight/rail/track 列表）、`views/detail.js`、`views/chronicles.js`、`core/router.js`、`core/export.js`；app.js 只留 boot/状态/委托。视图文件走 ensureMod 按需注入（与 B1 同一机制，拆完首屏再降）。CSS 暂不拆文件（单文件缓存友好），但按区块加目录注释。验收：每文件 ≤800 行；file:// 双击仍可用（脚本顺序声明在 index.html）。工作量 1–1.5 天，建议与 B1 合并做。

**B3 · P2 · 分段配速每次渲染重算**
- 证据：`splitsPanel(t)` → `computeSplits(t)` 在每次详情 render 时遍历全部原始点并做 2 次 `Date.parse`/点（app.js:1279-1316、1415）；14162 点轨迹在 SWR 静默刷新时反复重算。
- 改法：结果缓存到 `t._splits`（几何不变则分段不变）。工作量 10 min。（P2 并行落地中，作为反馈给实施者。）

**B4 · P2 · 搜索每键全量重建 DOM，无 debounce**
- 证据：input → applySearchQuery → render('keep') 整页 innerHTML（app.js:1870-1880、1960 附近委托）。100 卡规模尚可，但低端机连打可感。IME 保护已做对，不要动。
- 改法：非 IME 路径加 120 ms debounce（compositionend 立即触发）。验收：连打 10 键只重建 ≤2 次。工作量 0.5 h。

**B5 · P2 · SW 静态缓存只增不减**
- 证据：cache-first 按完整 URL（含 `?v=`）命中（sw.js:96-103）；activate 只删**别的 cache 名**（sw.js:20-27），同 CACHE 内旧版本资源永不清理。每次部署 +7 个新 URL，一年下来几十 MB 死缓存。
- 改法：activate 时以当前 index.html 引用的 `?v=` 为准，删同 CACHE 内不匹配的静态条目（保留 /api 与 index.html）；或版本号进 CACHE 名（`myworld-v2-<hash>`）整代切换。验收：两次部署后 caches.keys/条目数不累积。工作量 1 h。

**B6 · P2 · 导航 network-first 无超时**
- 证据：sw.js:78-88 导航先 fetch，失败才回落缓存。公司网「连得上但掐流」时 fetch 挂很久，外壳白屏。
- 改法：fetch 与 2.5 s 定时器 race，超时先给缓存 index.html（后台仍更新）。工作量 0.5 h。

### 2.3 移动端体验

**C1 · P1 · iOS 搜索框聚焦自动放大（经典坑）**
- 证据：`.search { font-size: 13px }`（style.css:2336）。iOS Safari 对 computed font-size <16px 的输入框聚焦时强制缩放页面，列表页每搜一次视角就跳。
- 改法：`@media (pointer: coarse) { .search { font-size: 16px } }`（不要加 maximum-scale=1，那会禁掉用户缩放，无障碍倒退）。验收：iPhone 聚焦搜索框视角不动。工作量 10 min。

**C2 · P1 · manifest 锁竖屏，与地图横屏展开互斥**
- 证据：manifest.webmanifest:8 `"orientation": "portrait"`；app.js:602-603 展开时 `screen.orientation.lock('landscape')`。已安装 PWA 里 manifest 的 orientation 覆盖优先，lock 直接 reject——横屏展开在 PWA 内失效（浏览器标签页里才有效）。
- 改法：manifest orientation 改 `"any"`（或删除）。验收：主屏幕 PWA 内点展开能横屏。工作量 5 min。

**C3 · P1 · 剖面↔地图光标只认 mousemove，手机全废**
- 证据：`document.addEventListener('mousemove', …)`（app.js:1950-1957）。用户主力是手机，P2-2 的联动在触摸设备上一次都不会触发。
- 改法：改 `pointermove`（覆盖触摸拖拽），`#profileWrap` 加 `touch-action: pan-y` 保证纵向滚动不被劫持；pointerleave 隐藏光标。验收：手机按住剖面拖动 → 地图 marker 同步。工作量 0.5 h。（反馈给 P2 实施者。）

**C4 · P2 · 底栏 5 tab 在 320px 屏每格 64px，标签 11px 且对比不足**
- 证据：tabbar__btn font-size 11px、color var(--ink-3)（style.css:172-186）；对比度见 D1。320px 屏「大事记」三字 33px 尚放得下，但余量已小。
- 改法：随 D1 提对比；≤340px 时标签降 10px 或图标+短 label（「大事记」→「大事」不建议，语义损失）。优先只做对比。工作量含在 D1。

### 2.4 可访问性

**D1 · P1 · 小字对比度系统性不达标（实测 WCAG 比值）**
- 实测（sRGB 相对亮度法）：
  - `--ink-3 #667089` on `--card #151d31` = **3.39**；on `--bg #0c1220` = **3.78**。它承担 footnote、meta、placeholder、tabbar 未选中标签、chip small、kv 单位等大量 11–12px 文本（style.css:18、2454、2466、2342 等）——AA 要求 4.5。
  - 统计页硬编码灰：`#5f6a83` on card = **3.10**（st-kpi__sub/st-duo__sub，style.css:1795、1846）；`#67718a` = **3.44**（st-curve__x，2118）；`#4d5670` = **2.30**（st-hours__h，2126）。
- 改法：`--ink-3` 提亮到 ≈`#8792ab`（on card ≈4.6）；统计页四个灰全部收编为 token（`--ink-3`/`--ink-2` 两档），小时轴标签至少 4.5。改一个变量全站受益。验收：axe/contrast 检查 11px 文本全 ≥4.5；视觉回归截图确认层级未塌。工作量 1–2 h。

**D2 · P1 · 交互语义缺口**
- 证据：chip 按钮无 `aria-pressed`（app.js:459-468）；fold 按钮无 `aria-expanded`/`aria-controls`（app.js:1027）；vtoggle 有 `role=tablist/tab` 但无方向键导航、无 `tabpanel` 关联（app.js:478-486）；netbar 无 role（A4）。
- 改法：chip/fold 补 aria 状态（委托里同步 setAttribute）；vtoggle 补 roving tabindex + ←→ 键（或降级为普通按钮组 + aria-pressed，语义更诚实）。工作量 1 h。

**D3 · P1 · 换页不移动焦点，读屏用户丢失位置**
- 证据：render() 非 keep 路径只 scrollTo(0)（app.js:1660 附近），焦点留在被 innerHTML 删掉的旧节点上 → 落回 body。
- 改法：swap 后对 `#view` 设 `tabindex="-1"` 并 `.focus({preventScroll:true})`（仅路由级切换，keep 不动）。工作量 0.5 h。

**D4 · P2 · reduced-motion 没关平滑滚动**
- 证据：`html { scroll-behavior: smooth }`（style.css:58）；reduced-motion 块只关 transition/animation（style.css:2878-2890）。
- 改法：reduced-motion 内 `html { scroll-behavior: auto }`。工作量 5 min。

**D5 · P2 · 无 skip-link；地图无键盘替代**
- 证据：index.html:44-66 顶栏后直接 main；GL canvas 不可键盘操作（离线 SVG 有 aria-label，算部分替代）。
- 改法：加「跳到内容」skip-link（focus 时可见）；地图宿主补 `role="img"` + 摘要 aria-label（距离/起终点），键盘用户至少获得文本等价。工作量 0.5 h。

### 2.5 视觉一致性（对齐系统第二轮债）

R1 落地时清过一遍，但**后加的统计页/大事记/城市明细/分段面板**又带进新漂移：

**E1 · P1 · 统计页自成一套色板与圆角**
- 证据：硬编码 `#8b94a8/#5f6a83/#67718a/#4d5670/#3ddc97/#38bdf8/#c084fc/#ffd166/#f2f6fd/#d5dcea` 等（style.css:1755-2135 整段），不走 `--ink-*`/`--ok`/`--brand`；圆角 `14px` ×5（1564、1666、1772、1808、1862）不在 16/12/8/6 家族；padding `12px 14px 11px`、`11px 12px`、`9px 6px`、`14px 14px 8px` 不在 4pt 刻度。
- 改法：统计页色板收编进 token（新增 `--st-accent` 等**语义 token**而非散落硬编码）；圆角 14→16（表面）或 12（控件）二选一；padding 上刻度。与 D1 同批做。工作量 0.5 天。

**E2 · P1 · 大事记带进字阶外字号**
- 证据：`.md blockquote` 与 `.chron-link__name` 用 `font-size: 14px`（style.css:2923、2931），字阶 11/12/13/15/17/20/24 之外；blockquote line-height 22px 不在 4pt 行高网格。
- 改法：14→13 或 15；行高 22→20/24。工作量 15 min。

**E3 · P2 · E2=32 内边线残留 14px 旧值**
- 证据：`.fold__body { padding: 0 14px 14px }`（style.css:1331）、`.flight__note { padding: 0 14px 12px }`（2454）、`.citylist { padding: 2px 14px }`（2642）、`.legend { padding: 0 14px 14px }`（449）。卡内文本左缘 = 16+14 = 30，与 E2=32 差 2px——正是 R1 修过的「四条边线」病复发。
- 改法：14→16（或 var(--sp-4)）。工作量 15 min。

**E4 · P2 · 孤儿 token 与孤儿圆角**
- 证据：`.split__bar` 用 `var(--card2, #101828)`，`--card2` 从未定义（style.css:2950）；`.map-expand` 圆角 10px（2539）、tmap 面板 14px + `padding: 9px 14px`（1564-1566）不在家族/刻度。
- 改法：定义 `--card2` 或改用 `--bg`；圆角归 12；padding 上刻度。工作量 15 min。

**E5 · P2 · 模板内联 style 23 处**
- 证据：app.js 内 `style="margin-top:16px"` 等 23 处（grep 计数），如 chronicle 详情 panel、home 最近行程 panel。
- 改法：收进 `.panel--flush` 等语义类。工作量 0.5 h。

### 2.6 信息架构与交互

**F1 · P2 · 筛选状态刷新即失**
- 证据：state 纯内存（app.js:201-215）。搜到一半误触刷新 → 全清。
- 改法：state 序列化进 sessionStorage（每 tab 一份），boot 时恢复；路由深链已覆盖视图模式，不冲突。工作量 1 h。

**F2 · P2 · 空态没有「清除筛选」出口**
- 证据：四处空态只有一句「这个筛选条件下没有记录」（app.js:964、1023、1128、1216）。用户搜错词后要点好几次 chip 才能回全量。
- 改法：空态加「清除搜索与筛选」按钮（委托里重置对应 state 键 + render('keep')）。工作量 0.5 h。

**F3 · P2 · 深链进详情后「返回」退出站点**
- 证据：back 按钮恒 `history.back()`（app.js:1858）。分享链接直接进 `#/track/x` 时 history 无前页 → 退出站。
- 改法：`history.length > 1 && document.referrer` 同源才 back，否则跳父路由（`#/tracks`）。工作量 15 min。

**F4 · P2 · 大事记关联行程 affordance 不一致**
- 证据：track 行是 `<a>` 可点（app.js:1225-1231），rail/flight 行是 `<div>` 不可点（1232-1240）——同列表里一半能点一半不能。
- 改法：rail/flight 行链到 `#/rail?q=车次` / `#/flights?q=航班号`（需 F1 的 query 深链支持，或至少链到列表页）。工作量 0.5 h（含深链 query）。

### 2.7 PWA / 离线 / 分享 / SEO

**G1 · P2 · 图标无 maskable purpose**
- 证据：manifest.webmanifest icons 均无 `"purpose": "maskable"`。Android 自适应图标会加白底letterbox。
- 改法：出一张带安全区 padding 的 maskable 512 并入 manifest。工作量 0.5 h（含设计）。

**H1 · P1 · meta description 与事实不符**
- 证据：index.html:10-13 仍写「数据全部为静态文件，无后端、无追踪」；og:description 已改 D1 口径，description 漏改。搜索结果摘要会撒谎。
- 改法：与 og:description 同文案。工作量 2 min。

**H2 · P2 · 无 robots.txt / sitemap.xml / canonical**
- 证据：仓库根无 robots.txt/sitemap.xml（ls 确认）；index.html 无 canonical。
- 改法：robots 放行 + sitemap 单 URL（hash 路由只有一个可索引页）+ canonical 指向部署域名。og:image 仍挂 Roadmap（依赖域名），**本审计不重复规划**。工作量 0.5 h。

**H3 · 需决策 · 分享链接的 per-route OG**
- 现状：hash 路由下所有分享 URL 的 OG 都是首页卡片；`#/track/x` 分享出去没有轨迹名/缩略图。P2-1 分享卡解决「图」，但「链接预览」需要服务端按路径出 meta。
- 选项：① 维持现状（分享靠 P2-1 图片）；② Worker 对 `?t=<id>` 查询参数做 HTML meta 注入（分享链接带 query，进站后 JS 归一成 hash）；③ 迁 history 路由（**反对**，破坏 file:// 与静态托管 simplicity）。建议 ②，但等域名落地后再议。

## 3. 改进建议（优先级 / 工作量 / 验收）

### Quick win（每条 <0.5 天，合计 ≈1 天）

| # | 内容 | 对应问题 | 工作量 | 验收 |
|---|---|---|---|---|
| Q1 | netbar 基类 + role | A4 | 5 min | 断网横幅排版正常、读屏播报 |
| Q2 | `#/cities` 补 wrap | A1 | 10 min | 边缘落 E1、无横向溢出 |
| Q3 | coarse pointer 搜索框 16px | C1 | 10 min | iPhone 聚焦不缩放 |
| Q4 | manifest orientation any | C2 | 5 min | PWA 内横屏展开可用 |
| Q5 | 几何/模块失败态 + 退避 | A2/A3 | 1 h | offline 出错误面板可重试，无死循环 |
| Q6 | `--ink-3` 提亮 + 统计灰收编 + reduced-motion 滚动 | D1/D4 | 1.5 h | 11px 文本对比 ≥4.5 |
| Q7 | compact `--ctl-h` 修正 | A5 | 15 min | compact 吸顶无缝 |
| Q8 | description 订正 + robots/sitemap/canonical | H1/H2 | 0.5 h | 搜索摘要与事实一致 |
| Q9 | 字阶/圆角/E2 残留清扫（14px、14 圆角、--card2） | E2/E3/E4 | 0.5 h | 字阶仅 11/12/13/15/17/20/24；圆角仅家族值 |
| Q10 | chip/fold aria 状态 + 空态清除按钮 | D2/F2 | 1 h | axe 语义检查通过；空态一键回全量 |

### 中期（0.5–1.5 天/项，建议顺序 B1+B2 → C3 → B5/B6 → D3/F1）

| # | 内容 | 对应问题 | 工作量 | 验收 |
|---|---|---|---|---|
| M1 | geo/raw/map 懒加载 + 依赖链 | B1 | 2 h | 首屏 JS ≈38 KB gz；详情/地图回归通过 |
| M2 | app.js 按视图拆模块（零构建） | B2 | 1–1.5 天 | 每文件 ≤800 行；file:// 可用 |
| M3 | 剖面光标 pointer 化 + 分段缓存 | C3/B3 | 0.5 h | 手机拖动联动；SWR 刷新不重算 |
| M4 | SW 缓存代际清理 + 导航超时回落 | B5/B6 | 1.5 h | 部署两代后缓存不累积；掐网 2.5 s 出外壳 |
| M5 | 换页焦点管理 + skip-link + 地图文本等价 | D3/D5 | 1 h | 读屏换页播报新页标题 |
| M6 | 筛选状态 sessionStorage + 空态/深链 query | F1/F4 | 1.5 h | 刷新保留筛选；大事记关联行可点 |
| M7 | 统计页 token 化整段 | E1 | 0.5 天 | 统计页无硬编码色/圆角/刻度外 padding |
| M8 | 搜索 debounce + 内联 style 收编 | B4/E5 | 1 h | 连打重建 ≤2 次；模板无裸 style |

### 需决策（先拍板再动）

- **H3** per-route OG：query 参数 meta 注入 vs 维持现状（等域名）。
- **G1** maskable 图标：需要一次图标设计（可复用 favicon 形）。
- **P2-4 离线包**与 B5 缓存清理策略要先对齐（IndexedDB 包与 SW 缓存的职责边界），避免两套离线互相打架。
- 统计页桌面档（≥1000 双列）是否跟进 R4：目前统计页在桌面仍是单列 680，与列表页 1040 双列不一致——**建议跟进**，但属设计决策。

## 4. 不建议做的

- **不引框架/构建链**（React/Vite/Tailwind）：72 KB gz 的零构建站换框架是净亏，且破坏 file:// 预览与「顺序即依赖」的可读性。
- **不迁 history 路由**：静态托管刷新 404、file:// 失效，收益仅 SEO，而 SEO 可由 H3② 低成本解决。
- **不引图表库**：stats.js 的 SVG/HTML 混合曲线已满足需求且体积为零。
- **不拆 CSS 为多文件**：单文件缓存命中率高、零构建下请求数宝贵；用区块注释治理即可。
- **不做浅色主题**：色板与地图深色样式强耦合，收益低、回归面大。
- **不重复 PRD 03/05 已规划项**（SWR/ETag、F1–F10、P2-1/3/4/5）：本审计只补盲区与新增债。
- **不用 maximum-scale=1 治 iOS 缩放**：禁用户缩放是无障碍倒退，用 16px 输入字号正解。

## 5. 给 P2 并行实施者的三条反馈

1. 剖面↔地图光标请直接用 `pointermove` + `touch-action: pan-y`（C3），否则手机主场景零收益。
2. `computeSplits` 结果缓存到 `t._splits`（B3），SWR 静默刷新会反复触发详情 render。
3. 新增 `.split__bar` 的 `--card2` 是未定义 token（E4），落 CSS 时请定义或改 `--bg`；分段面板字号/圆角请走字阶与家族（12px/6px 已合规，保持）。

## 5. 落地状态（2026-12）

Quick win Q1–Q10 已全部落地并验收：netbar 基类+role、cities 补 wrap（无横向溢出）、
coarse pointer 搜索 16px、manifest orientation any、几何/模块失败态+重试（灭死循环）、
--ink-3 提亮 #8792ab + 统计灰收编 token + reduced-motion 关平滑滚动、compact --ctl-h 77px、
description 订正 + robots/sitemap/canonical、字阶/圆角/E2 清扫、chip aria-pressed + fold
aria-expanded + 空态清除按钮。另修 A6（admin 链接/样式版本）、A7（下载复用 _segs）、
C3（pointerleave 隐藏光标 + touch-action）、D3（换页焦点）、D5（skip-link）。
中期已落地：M1（geo/raw/map 懒加载 + MOD_DEPS 依赖链，首屏不再白付 16.7 KB gz，
列表页实测不加载三者、详情按需加载）、M4（SW 缓存代际随 bump-cache 版本整体清理 +
导航 2.5s 超时回落外壳）、M6（筛选 sessionStorage 持久化，刷新保留）、M8（非 IME
搜索 120ms debounce）。M3 已随 P2 落地。剩余 M2（app.js 拆模块）、M5（焦点/skip 已部分）、
M7（统计页语义色板 --st-* 收编 + off-grid padding 上刻度）、M5（vtoggle roving
tabindex + 方向键导航、地图宿主 role=img + aria-label 摘要）已落地验收。
已知既有 quirk：深链 #/flights/stats 下 currentRoute 会用 hash 后缀覆盖 state，
导致 vtoggle 点击/方向键切不回列表（普通 #/flights 正常）；归入 M6 深链治理。
M2（app.js 拆模块 ≤800/文件）为结构重构，留单独一轮带全路由回归再做。需决策项待拍板。

## 6. M2 与四项决策落地（2026-12）

M2 完成：app.js 拆为 core.js(≤800) + views-home/tables/extra/detail + app.js(编排)，
零构建 script 顺序范式；core 暴露 window.MYWORLD.app（数据 getter/helper/mounts/离线/导出），
views 每次调用解构 A 取最新数据；13 路由回归零报错。
决策 H3：run_worker_first + ?r=<route> query 由 Worker 注入 per-route OG/canonical（实测生效）。
决策 G1：icon-maskable.svg（全出血+80% 安全区）入 manifest purpose=maskable。
决策 边界：SW=静态+外壳+/api 短缓存（代际清理）；IndexedDB 离线包=显式全量长期离线；互不互写（sw.js/core.js 注释）。
决策 桌面：统计页 ≥1000px 双列 1040 跟进 R4（实测 grid 两列）。
