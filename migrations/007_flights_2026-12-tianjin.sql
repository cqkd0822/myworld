-- 2026-12 天津往返（杭州萧山 ⇄ 天津滨海），来源：航旅纵横行程详情截图。
-- seed.sql 里同时记了这两行（id 103/104，供 git 审计）；本文件是往线上 D1 写入用的。
--
-- 不写死 id：INTEGER PRIMARY KEY 自动取 MAX(id)+1，避免与 seed.sql 的 102
-- 或 D1 里后来新增的行撞号；NOT EXISTS 保证重复执行不产生重复行。
-- delay 一律 = ata - sta（分钟，负=提前），与全站 A15 口径一致：
--   GS7852  计划 23:25 / 实际 22:48  → -37（提前 37 分，准点）
--   GS7851  计划 20:00 / 实际 20:33  → +33（晚 33 分，延误）
-- 票价为截图「含税票价」单人金额；未托运、客票号、订座编号等不入列，note 留空。
--
-- 执行：npx wrangler d1 execute myworld --remote --file=migrations/007_flights_2026-12-tianjin.sql

INSERT INTO flights (date, airline, flight_no, from_raw, to_raw, aircraft, reg, std, sta, ata, cabin, seat, price, delay, note)
SELECT '2026-12-04', '天津航空', 'GS7852', '杭州萧山T3', '天津滨海T2',
       '空客320-271(N)', 'B32DA', '21:15', '23:25', '22:48', '经济舱(B)', '57B', 339, -37, ''
WHERE NOT EXISTS (
  SELECT 1 FROM flights WHERE date = '2026-12-04' AND flight_no = 'GS7852'
);

INSERT INTO flights (date, airline, flight_no, from_raw, to_raw, aircraft, reg, std, sta, ata, cabin, seat, price, delay, note)
SELECT '2026-12-06', '天津航空', 'GS7851', '天津滨海T2', '杭州萧山T3',
       '空客321-231(SL)', 'B8389', '18:00', '20:00', '20:33', '经济舱(A)', '52H', 589, 33, ''
WHERE NOT EXISTS (
  SELECT 1 FROM flights WHERE date = '2026-12-06' AND flight_no = 'GS7851'
);
