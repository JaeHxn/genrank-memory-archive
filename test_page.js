// 실행: node --test test_page.js  (빌드 후 실행한다)
// docs/의 실제 index.html, core.js, app.js와 자료를 최소 DOM으로 실행해 '왜 많았나/적었나' 답을 확인한다.
// 배치, 색, 실제 터치는 확인하지 못한다. 그 부분은 browser_static.py가 맡는다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const DOCS = path.join(__dirname, 'docs'), read = f => fs.readFileSync(path.join(DOCS, f));

class El {
  constructor(tag, doc) { Object.assign(this, { tag, doc, attrs: {}, kids: [], on: {}, dataset: {}, value: '', validity: { valid: true } }); }
  set textContent(t) { this.kids = [String(t)]; }
  get textContent() { return this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = k; }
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

async function open(query, { fail = [] } = {}) {
  const html = read('index.html').toString();
  const doc = { ids: {}, createElement: t => new El(t, doc), createElementNS: (_, t) => new El(t, doc) };
  for (const m of html.matchAll(/<([\w-]+)[^>]*? id="([\w-]+)"/g)) doc.ids[m[2]] = Object.assign(new El(m[1], doc), { id: m[2] });
  const paths = Object.values(doc.ids).filter(e => e.tag === 'path');
  doc.getElementById = id => doc.ids[id] || null;
  doc.querySelectorAll = sel => sel === '#map path' ? paths : [];
  doc.ids.boot.textContent = html.match(/id="boot"[^>]*>(.*?)<\/script>/s)[1];
  doc.ids.region.options = [...html.match(/id="region">(.*?)<\/select>/s)[1].matchAll(/value="(\d+)"[^>]*>([^<]+)/g)].map(m => ({ value: m[1], textContent: m[2] }));
  doc.ids['why-panel'].hidden = true;
  doc.ids.topic.value = 'cities';
  const requested = [];
  const ctx = {
    document: doc, location: { href: 'https://example.test/' + query, search: query }, history: { replaceState() {} },
    matchMedia: () => ({ matches: false }), requestAnimationFrame: f => setImmediate(f), addEventListener() {},
    fetch: async f => { requested.push(f); if (fail.includes(f)) throw Error('fail'); return new Response(read(f)); },
    setTimeout: () => 0, clearTimeout() {}, console, Response, Blob, DecompressionStream, TextDecoder, URL, URLSearchParams
  };
  vm.createContext(ctx);
  for (const f of ['core.js', 'app.js']) vm.runInContext(read(f).toString(), ctx, { filename: f });
  const idle = async ok => { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); assert.ok(ok(), '시간 초과: ' + doc.ids.answer.textContent); };
  await idle(() => !doc.ids.answer.textContent.includes('불러오는 중'));
  return { doc, idle, requested, answer: () => doc.ids.answer.textContent, items: () => doc.ids.answer.all('li').map(li => li.attrs.class), links: () => doc.ids.answer.all('a').map(a => a.href) };
}
const has = (s, ...words) => { for (const w of words) assert.ok(s.includes(w), `'${w}' 없음: ${s}`); };

test('많았던 날: 계산, 확인된 일정, 추정, 나중의 AI 추천을 나눠 보여 준다', async () => {
  const p = await open('?date=2025-04-06&region=48129');
  has(p.answer(), '왜 많았나?', '평소 일요일보다 124% 많았습니다', '진해군항제', '이유였을 수 있습니다', '115,010명', '11일', '+124.4%', '2026-12-27 주차', 'AI 5종', '증명하지 않습니다', '일부입니다');
  assert.deepEqual(p.items(), ['stat', 'fact', 'guess', 'later']);
  has(p.links().join(' '), 'bigdata.gyeongnam.go.kr', 'https://www.genrank.com/ko-kr/q/cultural-best-general-3', 'https://www.genrank.com/ko-kr/q/events-best-general');
  has(p.doc.ids.brief.textContent, '진해구', '진해군항제');
  assert.ok(p.doc.ids['why-panel'].hidden, '색 설명은 따로 접혀 있어야 한다');
  has((await open('?date=2025-10-06&region=48170')).answer(), '+277.8%', '(언론)', 'AI 2종');
});

test('적었던 날: 행사 중 같은 요일과 비교하되 종료를 원인으로 단정하지 않는다', async () => {
  const p = await open('?date=2026-02-02&region=51790');
  has(p.answer(), '왜 적었나?', '25% 적었습니다', '종료 1일 뒤', '확인되지 않았습니다', '-24.7%', '2026년 1월 26일 (월)', 'AI 3종');
  assert.ok(!p.answer().includes('이유였을 수'));
});

test('확인된 행사가 없으면 모른다고 답하고, 없는 이름에 AI 근거를 붙이지 않는다', async () => {
  const p = await open('?date=2025-10-06&region=47130');
  has(p.answer(), '정확한 이유는 알 수 없습니다', '추측하지 않습니다');
  await p.idle(() => p.answer().includes('일자별 원인 미확인'));
  has(p.answer(), 'GenRank AI 지역 맥락', '실제 방문 이유를 증명하지 않습니다');
  assert.deepEqual(p.items(), ['stat', 'guess', 'later']);
  const q = await open('?date=2025-05-03&region=46860');
  has(q.answer(), '함평나비대축제', '정확히 같은 이름은 미확인');
  assert.ok(!q.links().some(h => h.includes('genrank')));
});

test('자료 없음, 미래, 불러오기 실패에는 비율을 만들지 않는다', async () => {
  for (const [date, word] of [['2026-12-25', '자료가 없어'], ['2027-04-06', '아직 방문 결과가 없는']]) {
    const p = await open(`?date=${date}&region=48129`);
    has(p.answer(), word);
    assert.ok(!p.answer().includes('%') && !p.items().length);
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
