# src/

> L2 | Parent: ../AGENTS.md

成员表

worker.js: Worker 入口，路由静态资产、D1 API（含大事记读写）和 R2 GPX。
geo.mjs: GPX 解析、几何统计、抽稀与输出。
raw.js: 原始轨迹点的紧凑编码与解码。

法则：本目录只放运行时代码；构建脚本放 tools/。
[PROTOCOL]: Update this header on change, then check AGENTS.md
