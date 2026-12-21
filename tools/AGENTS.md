# tools/

> L2 | Parent: ../AGENTS.md

成员表

build-tracks.mjs: 把原始 GPX 编译成 D1 种子与精简 GPX。
build-browser-geo.mjs: 把 src/geo.mjs 与 src/raw.js 打包成浏览器模块。
sync-r2-gpx.mjs: 上传/校验本地 GPX 到 R2 bucket `myworld-gpx`。
bump-cache.mjs: 更新静态资源缓存版本。
push.mjs: GitHub 推送兜底工具。
lint-data.mjs: 只读数据质量审计，镜像前端解析逻辑，硬错误退出码 1。
backup-d1.mjs: 导出远端 D1 到滚动单文件 backups/d1.sql，校验 R2 GPX 清单。
nightly-backup.sh: nightly 备份入口，快照无变化则跳过提交。
com.myworld.backup.plist: launchd 每日 03:30 调度模板，需用户手动 load。

法则：本目录是离线工具，不进 Worker 运行时。
[PROTOCOL]: Update this header on change, then check AGENTS.md
