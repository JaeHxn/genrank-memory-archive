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

test('주간 합계는 월요일 기준이며 결측을 0으로 처리하지 않는다', () => {
  const store = { 2025: {}, 2026: {} };
  const start = '2025-12-29';
  for (let i = 0; i < 7; i++) {
    const d = C.addDays(start, i);
    store[C.yearOf(d)][d] = { a: [i, null, 1] };
  }
  assert.equal(C.weekStart('2026-01-01'), start);
  assert.deepEqual(C.weekTotals(store, '2026-01-01', 'a'), {
    start, end: '2026-01-04', value: 21, weekdays: 10, weekend: 11, average: 3
  });
  delete store[2026]['2026-01-02'];
  assert.equal(C.weekTotals(store, start, 'a'), null);
  assert.equal(C.periodTotal(store, start, '2026-01-04', 'a'), null);
});

test('주간 백분위는 완성 주 10개 이상, 공동값은 중간 순위', () => {
  const store = { 2026: {} }, starts = C.weeksInYear(2026);
  for (let i = 0; i < 10; i++) for (let j = 0; j < 7; j++) {
    const d = C.addDays(starts[i], j);
    store[2026][d] = { a: [i < 2 ? 1 : i, null, 1] };
  }
  assert.equal(C.weeklyCell(store, starts[0], 'a').pct, 10);
  delete store[2026][C.addDays(starts[9], 1)];
  C.invalidateWeekly(store);  // 연도 객체를 제자리에서 고쳤을 때만 필요하다
  assert.equal(C.weeklyCell(store, starts[0], 'a').pct, null);
  assert.equal(C.weeklyCell(store, starts[9], 'a'), null);
});

test('주간 계산은 재사용하고, 그 해나 다음 해 자료가 새로 들어오면 다시 계산한다', () => {
  const start = '2025-12-29', store = {};
  const load = y => Object.fromEntries(Array.from({ length: 7 }, (_, i) => C.addDays(start, i))
    .filter(d => C.yearOf(d) === y).map(d => [d, { a: [1, null, 1], b: [2, null, 1] }]));
  const last = code => C.weeklySeries(store, 2025, code).at(-1).cell;
  assert.equal(last('a'), null);
  store[2025] = load(2025);
  assert.equal(last('a'), null);
  store[2026] = load(2026);
  assert.deepEqual([last('a').value, last('b').value], [7, 14]);
  assert.equal(C.weeklySeries(store, 2025, 'a'), C.weeklySeries(store, 2025, 'a'));
  assert.equal(C.weeklySeries({ ...store, 2026: {} }, 2025, 'a').at(-1).cell, null);
  store[2025] = {};
  assert.equal(last('a'), null);
});

test('전년 비교와 더 여유로운 날', () => {
  const l = C.lastYear({}, '2026-05-05', 'a');
  assert.equal(l.same.date, '2025-05-05');
  assert.equal(C.weekday(l.near.date), C.weekday('2026-05-05'));
  const store = { 2026: { '2026-05-05': { a: [9, 80, 40] }, '2026-05-06': { a: [2, 15, 40] }, '2026-05-07': { a: [3, 30, 40] } } };
  assert.equal(C.quieter(store, '2026-05-05', 'a', years).date, '2026-05-06');
  assert.equal(C.quieter(store, '2026-05-06', 'a', years), null);
});

// ---------- 왜 많았나/적었나 ----------
const EV = [{ code: 'a', name: '시험 행사', start: '2026-03-02', end: '2026-03-15' }];
function fill(f) {
  const days = {};
  for (let d = '2026-01-01'; d <= '2026-06-30'; d = C.addDays(d, 1)) days[d] = { a: [f(d), 50, 100], b: [f(d), 50, 100] };
  return { 2026: days };
}

test('행사 기간은 시작일과 종료일을 포함하고 다른 지역에는 붙지 않는다', () => {
  const on = (d, code = 'a') => C.eventsOn(EV, d, code).length;
  assert.deepEqual([on('2026-03-01'), on('2026-03-02'), on('2026-03-15'), on('2026-03-16'), on('2026-03-10', 'b')], [0, 1, 1, 0, 0]);
});

test('기준값: 앞뒤 42일 같은 요일, 선택일·행사일 제외, 최소 3일', () => {
  const dates = C.baselineDates('2026-03-11', 'a', EV);
  assert.equal(dates.length, 11);  // 12일 중 행사 기간인 3월 4일 제외
  assert.ok(!dates.includes('2026-03-11') && !dates.includes('2026-03-04'));
  assert.deepEqual([dates[0], dates.at(-1)], ['2026-01-28', '2026-04-22']);
  assert.ok(dates.every(d => C.weekday(d) === C.weekday('2026-03-11')));
  assert.equal(C.median([4, 1, 3, 2]), 2.5);
  const few = n => ({ 2026: Object.fromEntries(dates.slice(0, n).map((d, i) => [d, { a: [10 * (i + 1), null, n] }])) });
  assert.deepEqual(C.baseline(few(2), '2026-03-11', 'a', EV), { median: null, n: 2 });
  assert.deepEqual(C.baseline(few(3), '2026-03-11', 'a', EV), { median: 20, n: 3 });
});

test('많음, 적음, 비슷함과 근거 없는 원인 금지', () => {
  const at = (v, code) => C.explain(fill(d => d === '2026-03-11' ? v : 100), '2026-03-11', code, EV, years);
  const high = at(200, 'a'), low = at(50, 'a');
  assert.deepEqual([high.dir, high.reason, high.diff], ['high', 'event', 100]);
  assert.equal(at(200, 'b').reason, 'unknown');  // 다른 지역의 행사는 이유가 아니다
  assert.deepEqual([low.dir, low.reason], ['low', 'unknown']);  // 행사 중인데 적으면 행사를 이유로 대지 않는다
  assert.equal(at(105, 'a').reason, 'similar');
  assert.equal(at(0, 'b').diff, -100);
  const zero = C.explain(fill(d => d === '2026-03-11' ? 20 : 0), '2026-03-11', 'b', EV, years);
  assert.deepEqual([zero.status, zero.median, zero.diff], ['zerobase', 0, null]);
});

test('행사 종료 1~7일 뒤에만 행사 중 같은 요일과 비교한다', () => {
  const store = fill(d => d >= '2026-03-02' && d <= '2026-03-15' ? 400 : d > '2026-03-15' && d < '2026-03-26' ? 50 : 100);
  const at = d => C.explain(store, d, 'a', EV, years);
  const one = at('2026-03-16');
  assert.deepEqual([one.reason, one.after.days, one.after.ref.date, one.after.ref.diff], ['after', 1, '2026-03-09', -87.5]);
  assert.equal(at('2026-03-22').after.days, 7);
  assert.deepEqual([at('2026-03-23').after, at('2026-03-23').reason], [null, 'unknown']);
  const oneDay = [{ ...EV[0], start: '2026-03-15' }];  // 행사 중 같은 요일이 없으면 비교하지 않는다
  assert.equal(C.explain(store, '2026-03-16', 'a', oneDay, years).after.ref, null);
});

test('없는 자료와 미래에는 결과를 만들지 않는다', () => {
  const store = fill(() => 100);
  for (const [d, status] of [['2026-12-31', 'missing'], ['2027-03-10', 'plan']]) {
    const x = C.explain(store, d, 'a', EV, years);
    assert.deepEqual([x.status, x.diff, x.dir, x.reason], [status, null, null, null]);
  }
  assert.equal(C.explain({ 2026: { '2026-03-11': { a: [9, null, 1] } } }, '2026-03-11', 'a', EV, years).status, 'nobase');
});

test('배포 자료 회귀: 진해, 진주, 화천', () => {
  const fs = require('node:fs'), zlib = require('node:zlib'), path = require('node:path');
  const store = {};
  for (const y of years) store[y] = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'docs', `visitors-${y}.json.gz`)))).days;
  const { events } = JSON.parse(fs.readFileSync(path.join(__dirname, 'events.json'), 'utf8'));
  for (const [code, d, value, median, diff, n, reason] of [
    ['48129', '2025-04-06', 115010, 51250.5, 124.4, 11, 'event'],
    ['48170', '2025-10-06', 207060, 54803, 277.8, 11, 'event'],
    ['51790', '2026-01-31', 29802.5, 9254, 222, 7, 'event'],
    ['51790', '2026-02-02', 5684, 7549.5, -24.7, 7, 'after']]) {
    const x = C.explain(store, d, code, events, years);
    assert.deepEqual([x.value, x.median, +x.diff.toFixed(1), x.n, x.reason], [value, median, diff, n, reason], d);
  }
});
