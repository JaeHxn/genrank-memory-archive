// 실행: node --test test_page.js  (빌드 후 실행한다)
// docs/의 실제 index.html과 자료, static/의 core.js, app.js를 최소 DOM으로 실행해 '왜 많았나/적었나' 답을 확인한다.
// 배치, 색, 실제 터치는 확인하지 못한다. 그 부분은 browser_static.py가 맡는다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const DOCS = path.join(__dirname, 'docs'), read = f => fs.readFileSync(path.join(f.endsWith('.js') ? path.join(__dirname, 'static') : DOCS, f));

const WEEKLY = [20000, 100000, 400000, 850000];  // 빌드 값과 무관하게 주간 구간을 쓰는지만 본다

class El {
  constructor(tag, doc) { Object.assign(this, { tag, doc, attrs: {}, kids: [], on: {}, dataset: {}, value: '', validity: { valid: true } }); }
  set textContent(t) { this.kids = [String(t)]; }
  get textContent() { return this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = k; }
  before(...k) { this.prev = k; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.doc.ids[v] = this; if (k === 'href') this.href = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  get classList() { return { toggle() {} }; }
  addEventListener(t, f) { this.on[t] = f; }
  closest(sel) { return sel === this.tag ? this : null; }
  focus() {}
  scrollIntoView() {}
  all(tag) { return this.kids.flatMap(k => typeof k === 'string' ? [] : [...(k.tag === tag ? [k] : []), ...k.all(tag)]); }
}

async function open(query, { fail = [], evidence = null } = {}) {
  const html = read('index.html').toString();
  const doc = { ids: {}, createElement: t => new El(t, doc), createElementNS: (_, t) => new El(t, doc) };
  for (const m of html.matchAll(/<([\w-]+)[^>]*? id="([\w-]+)"/g)) doc.ids[m[2]] = Object.assign(new El(m[1], doc), { id: m[2] });
  const paths = Object.values(doc.ids).filter(e => e.tag === 'path');
  doc.getElementById = id => doc.ids[id] || null;
  doc.querySelectorAll = sel => sel === '#map path' ? paths : [];
  doc.ids.boot.textContent = JSON.stringify({ ...JSON.parse(html.match(/id="boot"[^>]*>(.*?)<\/script>/s)[1]), weeklyBreaks: WEEKLY });
  doc.ids.region.options = [...html.match(/id="region">(.*?)<\/select>/s)[1].matchAll(/value="(\d+)"[^>]*>([^<]+)/g)].map(m => ({ value: m[1], textContent: m[2] }));
  doc.ids['why-panel'].hidden = true;
  doc.ids.topic.value = 'cities';
  const requested = [];
  const ctx = {
    document: doc, location: { href: 'https://example.test/' + query, search: query }, history: { replaceState() {} },
    matchMedia: () => ({ matches: false }), requestAnimationFrame: f => setImmediate(f), addEventListener() {},
    fetch: async f => { requested.push(f); if (fail.includes(f)) throw Error('fail');
      if (!evidence || f !== 'genrank.json') return new Response(read(f));
      const ai = JSON.parse(read(f));
      ai.cities.entities.find(e => e.name === '경주').evidence = evidence;
      return new Response(JSON.stringify(ai));
    },
    setTimeout: () => 0, clearTimeout() {}, console, Response, Blob, DecompressionStream, TextDecoder, URL, URLSearchParams
  };
  vm.createContext(ctx);
  for (const f of ['core.js', 'app.js']) vm.runInContext(read(f).toString(), ctx, { filename: f });
  const idle = async ok => { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); assert.ok(ok(), '시간 초과: ' + doc.ids.answer.textContent); };
  await idle(() => !doc.ids.answer.textContent.includes('불러오는 중'));
  return { doc, idle, requested, Core: ctx.Core, answer: () => doc.ids.answer.textContent, items: () => doc.ids.answer.all('li').map(li => li.attrs.class), links: () => doc.ids.answer.all('a').map(a => a.href) };
}
const has = (s, ...words) => { for (const w of words) assert.ok(s.includes(w), `'${w}' 없음: ${s}`); };

test('많았던 날: 계산, 확인된 일정, 추정, 해당 주차 AI 자료 상태를 나눠 보여 준다', async () => {
  const p = await open('?date=2025-04-06&region=48129');
  has(p.answer(), '왜 많았나?', '평소 일요일보다 124% 많았습니다', '진해군항제', '이유였을 수 있습니다', '115,010명', '11일', '+124.4%', '관측 자료 미확인', '일부입니다');
  assert.deepEqual(p.items(), ['stat', 'fact', 'guess', 'later']);
  has(p.links().join(' '), 'bigdata.gyeongnam.go.kr');
  has(p.doc.ids.brief.textContent, '진해구', '진해군항제');
  assert.ok(p.doc.ids['why-panel'].hidden, '색 설명은 따로 접혀 있어야 한다');
  has((await open('?date=2025-10-06&region=48170')).answer(), '+277.8%', '(언론)', '관측 자료 미확인');
});

test('적었던 날: 행사 중 같은 요일과 비교하되 종료를 원인으로 단정하지 않는다', async () => {
  const p = await open('?date=2026-02-02&region=51790');
  has(p.answer(), '왜 적었나?', '25% 적었습니다', '종료 1일 뒤', '확인되지 않았습니다', '-24.7%', '2026년 1월 26일 (월)', '관측 자료 미확인');
  assert.ok(!p.answer().includes('이유였을 수'));
});

test('확인된 행사가 없으면 모른다고 답하고, 없는 이름에 AI 근거를 붙이지 않는다', async () => {
  const p = await open('?date=2025-10-06&region=47130');
  has(p.answer(), '정확한 이유는 알 수 없습니다', '추측하지 않습니다');
  has(p.answer(), 'GenRank AI 추천', '관측 자료 미확인');
  assert.deepEqual(p.items(), ['stat', 'guess', 'later']);
  const q = await open('?date=2025-05-03&region=46860');
  has(q.answer(), '함평나비대축제', '관측 자료 미확인');
  assert.ok(!q.links().some(h => h.includes('genrank')));
});

test('자료 없음, 미래, 불러오기 실패에는 비율을 만들지 않는다', async () => {
  for (const [date, word] of [['2026-12-25', '자료가 없어'], ['2027-04-06', '아직 방문 결과가 없는']]) {
    const p = await open(`?date=${date}&region=48129`);
    has(p.answer(), word);
    assert.ok(!p.answer().includes('%') && !p.items().includes('stat'));
  }
  const p = await open('?date=2026-01-31&region=51790', { fail: ['visitors-2025.json.gz'] });  // 비교 기간이 해를 넘는다
  has(p.answer(), '불러오지 못해');
  assert.ok(!p.answer().includes('%'));
});

test('지도를 누르거나 슬라이더를 움직이면 바로 답이 바뀐다', async () => {
  const p = await open('?date=2026-01-31&region=47130'), $ = p.doc.ids;
  $.map.on.click({ target: $.r51790 });
  await p.idle(() => p.answer().includes('산천어축제'));
  has(p.answer(), '왜 많았나?', '+222.0%');
  $.slider.on.input({ target: { value: '32' } });
  await p.idle(() => p.answer().includes('종료 1일 뒤'));
  $.why.on.click();
  has($['why-visit'].textContent, '백분위');  // 기존 색 설명은 따로 유지
  assert.deepEqual(p.requested.filter(f => f.includes('://')), []);
});

// ---------- 주간 ----------
const week = (date, more = '') => `?date=${date}&view=week&region=47130${more}`;
const ready = p => p.idle(() => p.doc.ids['weekly-text'].kids.length && !p.doc.ids.status.textContent.includes('불러오는 중') && p.doc.ids['ai-list'].kids.length);
const weeks2 = () => Object.fromEntries([2025, 2026].map(y => [y, JSON.parse(require('node:zlib').gunzipSync(read(`visitors-${y}.json.gz`))).days]));
const ko = n => new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(n);

test('주간 슬라이더는 월요일이 속한 해 안에서 한 주씩 움직인다', async () => {
  const p = await open(week('2026-01-01')), $ = p.doc.ids;
  await ready(p);
  assert.deepEqual([$.slider.max, $.slider.value], [51, 51]);  // 2025-12-29 주는 2025년의 마지막 주
  has($.slider.attrs['aria-valuetext'], '2025년 12월 29일', '2026년 1월 4일');
  $.slider.on.input({ target: { value: '0' } });
  await p.idle(() => $['day-label'].textContent.startsWith('2025년 1월 6일'));
  $.years.on.change({ target: { value: '2026' } });  // 해를 바꾸면 같은 번째 주로 간다
  await p.idle(() => $['day-label'].textContent.startsWith('2026년 1월 5일'));
  assert.equal($.slider.value, 0);
  $.units.on.change({ target: { name: 'unit', value: 'day' } });
  await p.idle(() => $.slider.max === 364);
  assert.equal($.slider.value, 4);
});

test('첫 자료 이전 주는 미확인이고 슬라이더는 범위 안에 둔다', async () => {
  const p = await open(week('2025-01-01')), $ = p.doc.ids;
  await ready(p);
  assert.equal($.slider.value, 0);
  has($.value.textContent, '미확인');
  has($['weekly-chart'].attrs['aria-label'], '2025년');
});

test('같은 주 안에서 날짜만 바뀌면 주간 차트와 목록을 다시 만들지 않는다', async () => {  // 계산 캐시는 core.js가 맡는다
  const p = await open('?date=2026-03-03&region=47130'), $ = p.doc.ids;
  await ready(p);
  await p.idle(() => p.requested.length === 3);
  await new Promise(r => setTimeout(r, 300));
  const bars = $['weekly-chart'].kids, list = $['weekly-text'].kids;
  $.date.on.input({ target: { value: '2026-03-05' } });
  await p.idle(() => $['day-label'].textContent.includes('3월 5일'));
  assert.ok($['weekly-chart'].kids === bars && $['weekly-text'].kids === list);
  $.date.on.input({ target: { value: '2026-03-10' } });
  await p.idle(() => $['day-label'].textContent.includes('3월 10일'));
  assert.ok($['weekly-chart'].kids !== bars);
});

test('주간 불러오기 실패와 자료 없음을 구분한다', async () => {
  const bad = await open(week('2026-03-04'), { fail: ['visitors-2026.json.gz'] });
  await ready(bad);
  for (const id of ['answer', 'level', 'kind', 'status']) has(bad.doc.ids[id].textContent, '불러오지 못');
  has(bad.doc.ids['weekly-text'].textContent, '불러오지 못함');
  const none = await open(week('2026-12-23'));
  await ready(none);
  has(none.answer(), '미확인');
  assert.ok(!none.answer().includes('불러오지 못'));
  // 다음 해 파일만 실패하면 그 해와 겹치지 않는 주는 그대로 보인다.
  const ok = await open(week('2025-06-04'), { fail: ['visitors-2026.json.gz'] });
  await ready(ok);
  has(ok.doc.ids.value.textContent, '한 주 합계');
  assert.ok(!ok.doc.ids.status.textContent.includes('불러오지 못'));
});

test('주간 차트와 비교는 월요일 기준 연도, 같은 축, 공통 완성 주를 쓴다', async () => {
  const p = await open(week('2026-01-01')), $ = p.doc.ids;
  await ready(p);
  has($['weekly-chart'].attrs['aria-label'], '2025년');
  assert.ok($['weekly-chart'].all('rect').some(r => r.attrs.class === 'bar'));
  $['compare-region'].value = '48129';
  $['compare-region'].on.change();
  await p.idle(() => $['weekly-comparison'].kids.length);
  const store = weeks2();
  const a = p.Core.weeklySeries(store, 2025, '47130'), b = p.Core.weeklySeries(store, 2025, '48129');
  const both = a.map((w, i) => [w.cell, b[i].cell]).filter(([x, y]) => x && y), sum = k => both.reduce((s, c) => s + c[k].value, 0);
  has($['period-total'].textContent, `${both.length}주`, ko(sum(0)), ko(sum(1)), '모두 완성');
  has($['weekly-comparison'].textContent, '백분위');
  const chart = $['weekly-compare-chart'];
  assert.equal(chart.all('path').length, 2);
  has(chart.textContent, ko(Math.max(...[...a, ...b].filter(w => w.cell).map(w => w.cell.value))));
});

test('주간 방문 규모 색과 범례는 주간 합계 구간을 쓰고 일별로 돌아오면 하루 구간을 쓴다', async () => {
  const p = await open(week('2026-03-04', '&mode=volume')), C = p.Core;
  await ready(p);
  const store = weeks2(), cells = C.weeklySnapshot(store, '2026-03-04', ['47130', '48129', '51790', '47940']);
  for (const [code, c] of Object.entries(cells)) assert.equal(p.doc.ids['r' + code].attrs['data-v'], String(C.absStep(c.value, WEEKLY)), code);
  has(p.doc.ids.legend.textContent, '20,000명 미만');
  p.doc.ids.units.on.change({ target: { name: 'unit', value: 'day' } });
  await p.idle(() => !p.doc.ids.legend.textContent.includes('20,000명 미만'));
});

// ---------- GenRank ----------
test('GenRank 등장 위치와 출처 있는 답변 일부를 보여 주고, 없으면 만들지 않는다', async () => {
  const evidence = [
    { model: '시험 모델', position: 2, text: '시험용 <b>답변</b> 문장', source: 'https://www.genrank.com/ko-kr/q/cities-best-general' },
    { model: '주소 오류', position: 3, text: '보이면 안 됨', source: 'javascript:alert(1)' }];
  const p = await open('?date=2026-12-27&region=47130', { evidence });
  await p.idle(() => p.answer().includes('실제 방문 이유를 증명하지 않습니다'));
  p.doc.ids.why.on.click();
  const texts = [p.answer(), p.doc.ids['why-ai'].textContent];
  for (const t of [...texts, p.doc.ids['ai-list'].textContent]) has(t, '등장 위치', '1, 1, 2, 2, 3, 5');
  for (const t of texts) { has(t, '시험용 <b>답변</b> 문장', '시험 모델'); assert.ok(!t.includes('보이면 안 됨')); }
  const q = await open('?date=2025-10-06&region=47130');
  q.doc.ids.why.on.click();
  await q.idle(() => q.answer().includes('관측 자료 미확인'));
  assert.ok(!q.answer().includes('시험용'));
  has(p.doc.ids['ai-list'].textContent, '장소를 지도에서 검색', '시험용 <b>답변</b> 문장');
});

test('slider scopes recommendations', async () => {
  const p = await open('?date=2026-12-27&region=47130'), $ = p.doc.ids, C = p.Core;
  await p.idle(() => p.answer().includes('실제 방문 이유를 증명하지 않습니다'));
  $.slider.on.input({ target: { value: C.dayIndex('2026-12-26') } });
  await p.idle(() => p.answer().includes('2026-12-20 주차 관측 자료 미확인'));
  assert.ok(!p.links().some(h => h.includes('genrank')));
  $.units.on.change({ target: { name: 'unit', value: 'week' } });
  await p.idle(() => $.slider.attrs['aria-label'] === '1년 중 주');
  assert.ok(!p.links().some(h => h.includes('genrank')));
  $.slider.on.input({ target: { value: C.weeksInYear(2026).indexOf('2026-12-28') } });
  await p.idle(() => p.answer().includes('2026-12-27 주차'));
  has(p.answer(), '월요일 기준', '미확인');
});

test('주간 비교와 행사 설명으로 본문과 지도 요약을 갱신한다', async () => {
  const p = await open('?date=2025-04-06&view=week&region=48129'), $ = p.doc.ids;
  await ready(p);
  has(p.answer(), '중간값', '진해군항제', '많았습니다', '이유였을 수 있습니다');
  has($.brief.textContent, '진해군항제', '많았습니다');
  $.slider.on.input({ target: { value: p.Core.weeksInYear(2025).indexOf('2025-02-03') } });
  await p.idle(() => !p.answer().includes('진해군항제'));
  has(p.answer(), '중간값', '이유 미확인');
});
