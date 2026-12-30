// 실행: node --test test_core.js  (아래 수치는 계산 검증용이며 배포 자료에 들어가지 않는다)
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('./static/core.js');
const years = [2025, 2026];

test('날짜: 윤년, 잘못된 날짜, 연도 이동', () => {
  assert.equal(C.parse('2026-02-29'), null);
  assert.equal(C.parse(null), null);
  assert.equal(C.daysInYear(2024), 366);
  assert.equal(C.fromIndex(2026, 364), '2026-12-31');
  assert.equal(C.dayIndex('2024-12-31'), 365);
  assert.equal(C.inYear('2024-02-29', 2025), '2025-02-28');
  assert.equal(C.label('2026-08-05'), '2026년 8월 5일 (수)');
  for (let i = 0; i < 365; i++) assert.equal(C.dayIndex(C.fromIndex(2026, i)), i);
});

test('색 단계 경계와 미확인', () => {
  assert.equal(C.shade(null), null);
  assert.equal(C.shade(0), 0);
  assert.equal(C.shade(100), 7);
  assert.equal(C.level(24.99), '한산');
  assert.equal(C.level(25), '보통');
  assert.equal(C.level(75), '높음');
  assert.equal(C.absStep(10, [10, 20]), 1);
  assert.equal(C.absStep(null, [10, 20]), null);
});

test('2027 계획은 같은 요일 ±7일 과거 표본만 쓰고, 표본 부족은 미확인', () => {
  const dates = C.planDates('2027-05-05', years);
  assert.ok(dates.length >= 4);
  for (const d of dates) {
    assert.equal(C.weekday(d), C.weekday('2027-05-05'));
    assert.ok(Math.abs(C.parse(d) - C.parse(C.inYear('2027-05-05', C.yearOf(d)))) <= 7 * 864e5);
  }
  const store = { 2025: { [dates[0]]: { a: [100, 20, 40], b: [5, 10, 40] } }, 2026: { [dates.at(-1)]: { a: [200, 40, 40] } } };
  const c = C.cell(store, '2027-05-05', 'a', years);
  assert.deepEqual([c.plan, c.value, c.pct, c.n], [true, 150, 30, 2]);
  assert.equal(C.cell(store, '2027-05-05', 'b', years), null);
});

test('없는 자료는 0이 아니라 null', () => {
  assert.equal(C.cell({}, '2026-01-01', 'a', years), null);
  assert.deepEqual(C.snapshot({}, '2026-01-01', ['a'], years), {});
  assert.equal(C.cell({ 2026: { '2026-01-01': { a: [0, 1, 40] } } }, '2026-01-01', 'a', years).value, 0);
});

test('순위 모드', () => {
  const rows = { a: { value: 10, pct: 90 }, b: { value: 99, pct: 10 }, c: { value: 50, pct: 20 }, d: { value: 1, pct: null } };
  const names = { a: '가', b: '나', c: '다', d: '라' };
  const ids = m => C.rank(rows, m, names, new Set(['c', 'a'])).map(r => r.code);
  assert.deepEqual(ids('popular'), ['a']);
  assert.deepEqual(ids('quiet'), ['b', 'c']);
  assert.deepEqual(ids('hidden'), ['c']);
  assert.deepEqual(ids('volume'), ['b', 'c', 'a', 'd']);
});

test('전년 비교와 더 여유로운 날', () => {
  const l = C.lastYear({}, '2026-05-05', 'a');
  assert.equal(l.same.date, '2025-05-05');
  assert.equal(C.weekday(l.near.date), C.weekday('2026-05-05'));
  const store = { 2026: { '2026-05-05': { a: [9, 80, 40] }, '2026-05-06': { a: [2, 15, 40] }, '2026-05-07': { a: [3, 30, 40] } } };
  assert.equal(C.quieter(store, '2026-05-05', 'a', years).date, '2026-05-06');
  assert.equal(C.quieter(store, '2026-05-06', 'a', years), null);
});
