#!/usr/bin/env node
/**
 * [INPUT]: 远端 D1（flights/rail/rail_voided/tracks）+ assets/data/airports.js 词典。
 * [OUTPUT]: 只读数据质量审计报告；硬错误退出码 1，供提交前/CI 拦截。
 * [POS]: tools/ 离线审计；镜像 data-utils.js 的解析逻辑，不改任何数据。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 *
 * 硬错误（会直接造成页面断线/统计漏算）：
 *   H1 铁路站名解析不出城市（线路图静默跳过该线）
 *   H2 航班机场名解析不出城市（航迹图/里程漏算）
 *   H3 轨迹 region/名字解析不出城市（城市统计漏算）
 * 警告（口径/一致性，不阻断）：
 *   W1 铁路缺 dep_time/arr_time 但 note 里有时刻（换乘归并用不到）
 *   W2 站名不带「站」后缀（与主流写法不一致）
 *   W3 未成行原因为空
 */
import { readFileSync } from 'node:fs';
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
const ENV = loadEnv();

function d1(sql) {
  const r = spawnSync(WRANGLER, ['d1', 'execute', 'myworld', '--remote', '--json', '--command', sql], {
    cwd: '/tmp', env: { ...ENV, CI: '1' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`d1 query failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout)[0].results;
}

// ---- 词典（与 data-utils.js 同源） ----
const src = readFileSync(join(ROOT, 'assets/data/airports.js'), 'utf8');
const cityBody = src.match(/cityCoords = \{([\s\S]*?)\n\};/)[1];
const CITIES = [...cityBody.matchAll(/^\s*([^\s:,[\]]+):/gm)].map((m) => m[1]);
const aliasBody = src.match(/stationCity = \{([\s\S]*?)\n\};/)[1];
const ALIAS = Object.fromEntries([...aliasBody.matchAll(/([^\s:,{}]+)\s*:\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
const CITY_KEYS = [...CITIES].sort((a, b) => b.length - a.length);
const ALIAS_KEYS = Object.keys(ALIAS).sort((a, b) => b.length - a.length);
// 轨迹城市别名与 data-utils.js 同源，避免两份副本漂移。
const duSrc = readFileSync(join(ROOT, 'assets/js/data-utils.js'), 'utf8');
const TRACK_ALIAS = Object.fromEntries(
  [...duSrc.match(/TRACK_CITY_ALIAS = \{([\s\S]*?)\};/)[1].matchAll(/([^\s:,{}]+)\s*:\s*'([^']+)'/g)]
    .map((m) => [m[1], m[2]]),
);

const prefixCity = (name) => CITY_KEYS.find((k) => name.startsWith(k)) || null;
function stationCity(raw) {
  const name = String(raw).replace(/火车站$/, '').replace(/站$/, '');
  const a = ALIAS_KEYS.find((k) => name.startsWith(k));
  if (a) return ALIAS[a];
  return prefixCity(name);
}
function airportCity(raw) {
  let name = String(raw).trim().replace(/[（(][^）)]*[）)]\s*$/, '');
  name = name.replace(/(T\d[A-Z]?)$/i, '').trim();
  return prefixCity(name);
}
function trackCity(t) {
  const parts = String(t.region || '').split('·').map((x) => x.trim());
  for (const src2 of [t.name, parts[1], parts[0]]) {
    const v = String(src2 || '');
    const c = prefixCity(v);
    if (c) return c;
    for (const k of Object.keys(TRACK_ALIAS)) if (v.includes(k)) return TRACK_ALIAS[k];
  }
  return null;
}

// ---- 审计 ----
const hard = [];
const warn = [];
const rail = d1('SELECT id,date,train,from_station,to_station,note,dep_time,arr_time FROM rail');
const flights = d1('SELECT id,date,flight_no,from_raw,to_raw FROM flights');
const tracks = d1('SELECT id,name,region FROM tracks');
const voided = d1('SELECT train,date,reason FROM rail_voided');

for (const r of rail) {
  for (const st of [r.from_station, r.to_station]) {
    if (!stationCity(st)) hard.push(`H1 铁路#${r.id} ${r.train} 站名「${st}」解析不出城市`);
    if (!/站$/.test(st)) warn.push(`W2 铁路#${r.id} 站名「${st}」不带「站」后缀`);
  }
  const hasClock = /\d{1,2}:\d{2}/.test(r.note || '');
  if ((!r.dep_time || !r.arr_time) && hasClock) warn.push(`W1 铁路#${r.id} ${r.train} 缺时刻列（note 里有）`);
}
for (const f of flights) {
  for (const ap of [f.from_raw, f.to_raw]) {
    if (!airportCity(ap)) hard.push(`H2 航班#${f.id} ${f.flight_no} 机场「${ap}」解析不出城市`);
  }
}
for (const t of tracks) {
  if (!trackCity(t)) hard.push(`H3 轨迹 ${t.id}「${t.name}」region「${t.region}」解析不出城市`);
}
for (const v of voided) {
  if (!v.reason || !v.reason.trim()) warn.push(`W3 未成行 ${v.train} ${v.date} 原因为空`);
}

console.log(`审计对象：铁路 ${rail.length} · 航班 ${flights.length} · 轨迹 ${tracks.length} · 未成行 ${voided.length}`);
console.log(`词典：城市 ${CITIES.length} · 站名别名 ${ALIAS_KEYS.length}`);
console.log(`\n硬错误 ${hard.length}：`);
hard.forEach((x) => console.log('  ✘ ' + x));
console.log(`\n警告 ${warn.length}：`);
warn.forEach((x) => console.log('  ⚠ ' + x));
console.log(hard.length ? '\n结果：FAIL（存在硬错误）' : '\n结果：PASS（无硬错误）');
process.exit(hard.length ? 1 : 0);
