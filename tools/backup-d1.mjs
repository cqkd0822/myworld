#!/usr/bin/env node
/**
 * [INPUT]: 远端 D1（wrangler d1 export）+ R2 GPX 清单 .r2-gpx-manifest.json。
 * [OUTPUT]: 滚动单文件快照 backups/d1.sql（覆盖写），供 nightly 提交回 Git 做 diff 审计；
 *           并校验 R2 GPX 清单与本地原件数量一致。
 * [POS]: tools/ 离线备份；不改动生产数据。配合 launchd 每日跑（见 tools/com.myworld.backup.plist）。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 *
 * 为什么是滚动单文件而非每日新文件：单文件覆盖写让 Git 历史成为「数据 diff 审计」，
 * 且体积有界；每日新文件会让仓库一年膨胀数百 MB。异地版本副本另由 R2 dated key 承担。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WRANGLER = join(process.env.HOME, '.npm/_npx/32026684e21afda6/node_modules/.bin/wrangler');

function loadEnv() {
  const env = { ...process.env };
  for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}
const ENV = { ...loadEnv(), CI: '1' };

// 1. 导出远端 D1 全量（含 schema）到滚动单文件。
mkdirSync(join(ROOT, 'backups'), { recursive: true });
const out = join(ROOT, 'backups', 'd1.sql');
const exp = spawnSync(WRANGLER, ['d1', 'export', 'myworld', '--remote', `--output=${out}`], {
  cwd: '/tmp', env: ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
});
if (exp.status !== 0) { console.error(exp.stderr || exp.stdout); process.exit(1); }
const size = readFileSync(out).length;
console.log(`✓ D1 快照 → backups/d1.sql（${(size / 1024).toFixed(0)} KB）`);

// 2. R2 GPX 清单校验：清单存在、对象数与本地原件+精简件一致。
const manifestPath = join(ROOT, '.r2-gpx-manifest.json');
if (!existsSync(manifestPath)) {
  console.log('⚠ 无 .r2-gpx-manifest.json；先跑 node tools/sync-r2-gpx.mjs 生成');
} else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const localCount = ['gpx', join('tools', 'source')]
    .flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith('.gpx'))).length;
  const ok = manifest.objects.length === localCount;
  console.log(`${ok ? '✓' : '✘'} R2 清单 ${manifest.objects.length} 对象 vs 本地 ${localCount} 个 GPX`);
  if (!ok) process.exitCode = 1;
}
console.log('备份完成。提交：git add backups/d1.sql && git commit && node tools/push.mjs');
