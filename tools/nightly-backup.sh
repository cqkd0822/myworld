#!/bin/zsh
# nightly：D1 快照 → 滚动单文件 → 提交回 Git（diff 审计）→ 推送（含 API 兜底）。
# 由 launchd 每日调用（tools/com.myworld.backup.plist）。无变更时 commit 跳过、不推送。
set -e
cd "$(dirname "$0")/.."
node tools/backup-d1.mjs
git add backups/d1.sql
if git diff --cached --quiet; then
  echo "快照无变化，跳过提交"
else
  git commit -q -m "backup: D1 快照 $(date +%F)"
  node tools/push.mjs
fi
