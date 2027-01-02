/* 여행온도 365 계산 모듈. DOM을 쓰지 않으며 브라우저(window.Core)와 Node 테스트가 함께 사용한다.
   store = {2025:{'2025-01-01':{'47130':[추정값, 연도 내 백분위|null, 확보일수]}}, 2026:{...}} */
(function (root) {
  const DAY = 86400000;
  const LEVELS = ['한산', '보통', '많음', '높음'];
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  // 날짜는 모두 UTC 자정으로만 계산해 사용자의 시간대·서머타임 영향을 받지 않는다.
  function parse(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null;
    const t = Date.parse(d + 'T00:00:00Z');
    return Number.isNaN(t) || iso(t) !== d ? null : t;
  }
  function iso(t) { return new Date(t).toISOString().slice(0, 10); }
  function addDays(d, n) { return iso(parse(d) + n * DAY); }
  function yearOf(d) { return +d.slice(0, 4); }
  function daysInYear(y) { return Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / DAY); }
  function dayIndex(d) { return Math.round((parse(d) - Date.UTC(yearOf(d), 0, 1)) / DAY); }
  function fromIndex(y, i) { return iso(Date.UTC(y, 0, 1) + i * DAY); }
  function weekday(d) { return new Date(parse(d)).getUTCDay(); }
  // 2월 29일을 평년으로 옮길 때는 2월 28일로 맞춘다.
  function inYear(d, y) { const s = y + d.slice(4); return parse(s) === null ? y + '-02-28' : s; }
  function label(d) { return `${+d.slice(0, 4)}년 ${+d.slice(5, 7)}월 ${+d.slice(8)}일 (${WEEK[weekday(d)]})`; }

  function shade(p) { return p === null || p === undefined ? null : Math.min(7, Math.floor(p / 12.5)); }
  function level(p) { return p === null || p === undefined ? null : LEVELS[Math.min(3, Math.floor(p / 25))]; }
  function absStep(v, breaks) {
    if (v === null || v === undefined || !breaks || !breaks.length) return null;
    let i = 0;
    while (i < breaks.length && v >= breaks[i]) i++;
    return i;
  }

  function raw(store, d, code) {
    const days = store[yearOf(d)];
    return (days && days[d] && days[d][code]) || null;
  }
  // 계획 연도: 과거 각 연도의 같은 월·일 ±7일 안에서 같은 요일인 날짜들.
  function planDates(d, years) {
    const out = [], w = weekday(d);
    for (const y of years) {
      const center = inYear(d, y);
      for (let k = -7; k <= 7; k++) { const x = addDays(center, k); if (weekday(x) === w) out.push(x); }
    }
    return out;
  }
  function mean(a) { return a.reduce((s, x) => s + x, 0) / a.length; }
  // 표본이 두 개 미만이면 추정하지 않는다(null = 미확인, 0 아님).
  function planCell(store, dates, code) {
    const samples = [];
    for (const x of dates) { const c = raw(store, x, code); if (c) samples.push({ date: x, value: c[0], pct: c[1] }); }
    if (samples.length < 2) return null;
    const pcts = samples.filter(s => s.pct !== null).map(s => s.pct);
    return { plan: true, value: mean(samples.map(s => s.value)), pct: pcts.length >= 2 ? mean(pcts) : null, n: samples.length, samples };
  }
  function isPlan(d, years) { return !years.includes(yearOf(d)); }
  function cell(store, d, code, years, dates) {
    if (isPlan(d, years)) return planCell(store, dates || planDates(d, years), code);
    const c = raw(store, d, code);
    return c ? { plan: false, value: c[0], pct: c[1], n: c[2] } : null;
  }
  function snapshot(store, d, codes, years) {
    const dates = isPlan(d, years) ? planDates(d, years) : null, out = {};
    for (const code of codes) { const c = cell(store, d, code, years, dates); if (c) out[code] = c; }
    return out;
  }

  // 주의 기준 연도는 월요일이 속한 해다. 결측일이 하나라도 있으면 합산하지 않는다.
  function weekStart(d) { return addDays(d, -((weekday(d) + 6) % 7)); }
  function periodTotal(store, start, end, code) {
    let total = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const c = raw(store, d, code);
      if (!c) return null;
      total += c[0];
    }
    return total;
  }
  function weekTotals(store, d, code) {
    const start = weekStart(d), end = addDays(start, 6);
    const value = periodTotal(store, start, end, code);
    if (value === null) return null;
    const weekdays = periodTotal(store, start, addDays(start, 4), code);
    return { start, end, value, weekdays, weekend: value - weekdays, average: value / 7 };
  }
  function weeksInYear(y) {
    const out = [];
    for (let d = weekStart(`${y}-01-01`); d <= `${y}-12-31`; d = addDays(d, 7)) {
      if (yearOf(d) === y) out.push(d);
    }
    return out;
  }
  // 주는 그 해와 다음 해 자료만 쓴다. 두 연도 객체가 그대로면 지난 결과를 공유하므로 반환값을 고치지 않는다.
  // 연도 객체를 제자리에서 고쳤다면 invalidateWeekly(store)를 부른다.
  const weeklyCache = new WeakMap();
  function invalidateWeekly(store) { weeklyCache.delete(store); }
  function weeklySeries(store, y, code) {
    if (!weeklyCache.has(store)) weeklyCache.set(store, new Map());
    const cache = weeklyCache.get(store), key = `${y}:${code}`, hit = cache.get(key);
    if (hit && hit.now === store[y] && hit.next === store[y + 1]) return hit.weeks;
    const weeks = weeksInYear(y).map(d => ({ start: d, end: addDays(d, 6), cell: weekTotals(store, d, code) }));
    const values = weeks.filter(w => w.cell).map(w => w.cell.value);
    for (const w of weeks) if (w.cell) {
      const less = values.filter(v => v < w.cell.value).length;
      const equal = values.filter(v => v === w.cell.value).length;
      w.cell.pct = values.length < 10 ? null : (less + equal / 2) / values.length * 100;
      w.cell.n = values.length;
      w.cell.plan = false;
    }
    cache.set(key, { now: store[y], next: store[y + 1], weeks });
    return weeks;
  }
  function weeklyCell(store, d, code) {
    const start = weekStart(d);
    return weeklySeries(store, yearOf(start), code).find(w => w.start === start).cell;
  }
  function weeklySnapshot(store, d, codes) {
    const out = {};
    for (const code of codes) { const c = weeklyCell(store, d, code); if (c) out[code] = c; }
    return out;
  }

  // 후보 정렬. 여러 지표를 합친 점수는 만들지 않는다.
  function rank(rows, mode, names, aiUnits) {
    const list = Object.entries(rows).map(([code, c]) => ({ code, name: names[code], value: c.value, pct: c.pct }));
    const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
    if (mode === 'volume') return list.sort((a, b) => b.value - a.value || byName(a, b));
    const known = list.filter(r => r.pct !== null);
    if (mode === 'popular') return known.filter(r => r.pct >= 50).sort((a, b) => b.pct - a.pct || byName(a, b));
    if (mode === 'quiet') return known.filter(r => r.pct < 50).sort((a, b) => a.pct - b.pct || byName(a, b));
    return known.filter(r => r.pct <= 25 && aiUnits.has(r.code)).sort((a, b) => a.pct - b.pct || byName(a, b));
  }

  // 전년 비교: 같은 월·일과, 그 날짜에서 가장 가까운 같은 요일.
  function lastYear(store, d, code) {
    const same = inYear(d, yearOf(d) - 1);
    let near = same;
    for (let k = -3; k <= 3; k++) { const x = addDays(same, k); if (weekday(x) === weekday(d)) near = x; }
    return { same: { date: same, cell: raw(store, same, code) }, near: { date: near, cell: raw(store, near, code) } };
  }
  // 앞뒤 7일 중 선택일보다 상대 수준이 낮은 날 하나.
  function quieter(store, d, code, years) {
    const now = cell(store, d, code, years);
    if (!now || now.pct === null) return null;
    let best = null;
    for (let k = -7; k <= 7; k++) {
      const x = addDays(d, k);
      if (!k || yearOf(x) !== yearOf(d)) continue;
      const c = cell(store, x, code, years);
      if (c && c.pct !== null && c.pct < (best ? best.pct : now.pct)) best = { date: x, pct: c.pct, value: c.value };
    }
    return best;
  }

  // ---------- 왜 많았나/적었나 ----------
  const WINDOW = 42, MIN_SAMPLES = 3, SIMILAR = 10, AFTER = 7;
  function eventsOn(events, d, code) { return events.filter(e => e.code === code && e.start <= d && d <= e.end); }
  function median(a) { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  // 앞뒤 42일의 같은 요일. 선택일과 그 지역의 알려진 행사일은 뺀다.
  function baselineDates(d, code, events) {
    const out = [];
    for (let k = -WINDOW; k <= WINDOW; k += 7) { const x = addDays(d, k); if (k && !eventsOn(events, x, code).length) out.push(x); }
    return out;
  }
  function baseline(store, d, code, events) {
    const samples = [];
    for (const x of baselineDates(d, code, events)) { const c = raw(store, x, code); if (c) samples.push(c[0]); }
    return { median: samples.length >= MIN_SAMPLES ? median(samples) : null, n: samples.length };
  }
  // 종료 1~7일 뒤라면, 행사 중 가장 늦은 같은 요일(자료가 있는 날)과 비교한다.
  function afterEvent(store, d, code, events) {
    const now = raw(store, d, code);
    const ended = events.filter(e => e.code === code && e.end < d && d <= addDays(e.end, AFTER)).sort((a, b) => a.end < b.end ? 1 : -1)[0];
    if (!ended || !now) return null;
    let ref = null;
    for (let x = addDays(d, -7); x >= ended.start && !ref; x = addDays(x, -7)) {
      const c = raw(store, x, code);
      if (c && c[0] > 0) ref = { date: x, value: c[0], diff: (now[0] / c[0] - 1) * 100 };
    }
    return { event: ended, days: Math.round((parse(d) - parse(ended.end)) / DAY), ref };
  }
  /* status: plan(아직 오지 않은 계획 연도) / missing(자료 없음) / nobase(비교 표본 부족) / ok
     reason: event(많았고 행사 중, 가능성만) / after(적었고 행사 직후, 원인 단정 안 함) / unknown / similar / null */
  function explain(store, d, code, events, years) {
    const out = { status: 'ok', value: null, median: null, n: 0, diff: null, dir: null, during: [], after: null, reason: null };
    if (isPlan(d, years)) return { ...out, status: 'plan' };
    out.during = eventsOn(events, d, code);
    const now = raw(store, d, code);
    if (!now) return { ...out, status: 'missing' };
    const b = baseline(store, d, code, events);
    out.value = now[0]; out.n = b.n;
    if (b.median === null) return { ...out, status: 'nobase' };
    if (b.median === 0) return { ...out, median: 0, status: 'zerobase' };
    out.median = b.median;
    out.diff = (now[0] / b.median - 1) * 100;
    out.dir = Math.abs(out.diff) < SIMILAR ? 'similar' : out.diff > 0 ? 'high' : 'low';
    if (out.dir === 'low' && !out.during.length) out.after = afterEvent(store, d, code, events);
    out.reason = out.dir === 'similar' ? 'similar' : out.dir === 'high' && out.during.length ? 'event' : out.after ? 'after' : 'unknown';
    return out;
  }

  const Core = { eventsOn, median, baselineDates, baseline, afterEvent, explain, LEVELS, WEEK, parse, iso, addDays, yearOf, daysInYear, dayIndex, fromIndex, weekday, inYear, label, shade, level, absStep, planDates, planCell, isPlan, cell, snapshot, weekStart, periodTotal, weekTotals, weeksInYear, invalidateWeekly, weeklySeries, weeklyCell, weeklySnapshot, rank, lastYear, quieter };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
