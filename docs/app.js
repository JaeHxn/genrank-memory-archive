/* 여행온도 365 화면. 빌드된 같은 폴더의 파일만 읽고 외부 API는 호출하지 않는다. */
(() => {
  const C = Core, $ = id => document.getElementById(id);
  const boot = JSON.parse($('boot').textContent);
  const { years, planYear, files, breaks, events } = boot;
  const allYears = [...years, planYear];
  const paths = [...document.querySelectorAll('#map path')];
  const codes = paths.map(p => p.id.slice(1));
  const pathOf = Object.fromEntries(paths.map(p => [p.id.slice(1), p]));
  const names = Object.fromEntries([...$('region').options].map(o => [o.value, o.textContent]));
  const store = {}, failed = new Set(), requested = new Set();
  let ai = null, aiFailed = false, aiUnits = new Set();
  let day = boot.defaultDate, region = boot.defaultRegion, mode = 'popular', unit = 'day';
  let rows = {}, timer = null, frame = 0, urlTimer = 0, heatKey = '', hoverCode = null;

  const num = n => new Intl.NumberFormat('ko-KR', { maximumFractionDigits: n < 100 ? 1 : 0 }).format(n);
  const pctText = p => `백분위 ${Math.round(p)}`;
  function el(tag, text, attrs = {}) {
    const e = document.createElement(tag);
    if (text !== undefined && text !== null) e.textContent = text;
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }
  function svg(tag, attrs, text) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const isPlan = d => C.isPlan(d, years);
  const neededYears = d => {
    if (unit === 'day') return isPlan(d) ? years : [C.yearOf(d)];
    const start = C.weekStart(d), y = C.yearOf(start), selectedYear = C.yearOf(d);
    return [...new Set([selectedYear, y, y + 1, selectedYear + 1])];
  };
  const loading = d => neededYears(d).some(y => files[y] && !store[y] && !failed.has(y));
  const broken = d => neededYears(d).some(y => files[y] && failed.has(y));
  const get = (d, code) => C.cell(store, d, code, years);
  const dateText = d => `${+d.slice(0, 4)}년 ${+d.slice(5, 7)}월 ${+d.slice(8)}일`;
  const weekLabel = start => {
    const end = C.addDays(start, 6);
    return `${dateText(start)} ~ ${C.yearOf(start) === C.yearOf(end) ? `${+end.slice(5, 7)}월 ${+end.slice(8)}일` : dateText(end)}`;
  };

  // ---------- 불러오기 ----------
  async function loadYear(y) {
    if (!files[y] || requested.has(y)) return;
    requested.add(y);
    try {
      const res = await fetch(files[y]);
      if (!res.ok) throw Error(res.status);
      let buf = await res.arrayBuffer();
      const b = new Uint8Array(buf);
      // 서버가 이미 압축을 풀어 보냈을 수도 있으므로 gzip 표식을 확인한다.
      if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      store[y] = JSON.parse(new TextDecoder().decode(buf)).days;
    } catch { failed.add(y); }
    heatKey = '';
    render();
  }
  function ensureYears(d) {
    for (const y of neededYears(d)) if (files[y] && !requested.has(y)) loadYear(y);
  }
  async function loadAI() {
    try {
      const res = await fetch('genrank.json');
      if (!res.ok) throw Error(res.status);
      ai = await res.json();
      for (const t of Object.values(ai)) for (const e of t.entities) if (e.match === 'unit') aiUnits.add(e.code);
    } catch { aiFailed = true; }
    renderTopic(); render();
  }

  // ---------- 그리기 ----------
  function schedule() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); }
  function setDay(d) {
    if (C.parse(d) === null || !allYears.includes(C.yearOf(d))) return false;
    day = d; ensureYears(day); schedule(); return true;
  }
  function setRegion(code, reveal) {
    if (!Object.hasOwn(names, code) || !Object.hasOwn(pathOf, code)) return;
    region = code; schedule();
    if (reveal && matchMedia('(max-width:900px)').matches) $('detail').scrollIntoView({ block: 'start' });
  }

  function render() {
    const y = C.yearOf(day), i = C.dayIndex(day);
    rows = unit === 'week' ? C.weeklySnapshot(store, day, codes) : C.snapshot(store, day, codes, years);
    $('slider').max = C.daysInYear(y) - 1;
    $('slider').value = i;
    $('slider').setAttribute('aria-valuetext', C.label(day));
    if (document.activeElement !== $('date') || $('date').validity.valid) $('date').value = day;
    $('day-label').textContent = unit === 'week' ? `${weekLabel(C.weekStart(day))} 한 주` : C.label(day);
    $('kind').textContent = unit === 'week'
      ? (rows[region] ? '완성된 월~일 방문자 추정값 합계' : loading(day) ? '주간 자료를 불러오는 중입니다.' : '이 지역의 완성된 주간 자료는 미확인입니다.')
      : isPlan(day) ? '과거 같은 시기 평균으로 본 참고값, 실측 아님' : '';
    for (const r of document.querySelectorAll('input[name=year]')) r.checked = +r.value === y;
    for (const r of document.querySelectorAll('input[name=unit]')) r.checked = r.value === unit;
    renderMap(); renderRanking(); renderDetail();
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => history.replaceState(null, '', shareUrl()), 300);
  }

  function renderMap() {
    const vol = mode === 'volume' && breaks.length > 0;
    const hits = mode === 'hidden' ? new Set(C.rank(rows, 'hidden', names, aiUnits).map(r => r.code)) : null;
    $('map').classList.toggle('candidates', !!(hits && hits.size));
    for (let k = 0; k < paths.length; k++) {
      const p = paths[k], c = rows[codes[k]];
      const s = c && !vol ? C.shade(c.pct) : null, v = c && vol ? C.absStep(c.value, breaks) : null;
      if (s == null) p.removeAttribute('data-s'); else p.setAttribute('data-s', s);
      if (v == null) p.removeAttribute('data-v'); else p.setAttribute('data-v', v);
      p.classList.toggle('on', codes[k] === region);
      p.classList.toggle('hit', !!(hits && hits.has(codes[k])));
      p.setAttribute('aria-label', `${names[codes[k]]}, ${short(c)}`);
      p.setAttribute('aria-pressed', codes[k] === region);
    }
    const n = Object.keys(rows).length, comparable = Object.values(rows).filter(c => c.pct !== null).length;
    let text;
    if (loading(day)) text = '방문자 자료를 불러오는 중입니다.';
    else if (broken(day)) text = '방문자 자료를 불러오지 못했습니다. 새로고침해 주세요. 회색은 0명이 아닙니다.';
    else if (n) text = vol ? `${n}개 시군구 방문자 추정값 확인 · ${codes.length - n}개 미확인(회색, 0명 아님)` : `${n}개 시군구 방문자 추정값 확인 · ${comparable}개 온도 산정 · ${n-comparable}개 비교 자료 부족 · ${codes.length-n}개 미확인(회색은 0명 아님)`;
    else text = unit === 'week' ? '이 주의 완성된 방문자 자료는 미확인입니다. 회색은 0명이 아닙니다.' : '이 날짜의 방문자 자료는 미확인입니다. 회색은 0명이 아닙니다.';
    $('status').textContent = text;
    renderLegend(vol); renderHover();
  }
  function renderHover() { const code = hoverCode || region; $('hover').textContent = `${names[code]} · ${short(rows[code])}`; }
  function short(c) {
    if (!c) return '미확인';
    if (mode === 'volume') return `추정 ${num(c.value)}명`;
    return c.pct === null ? '비교 자료 부족' : `${C.level(c.pct)}, ${pctText(c.pct)}`;
  }
  let legendFor = null;
  function renderLegend(vol) {
    if (legendFor === vol) return;
    legendFor = vol;
    const items = vol
      ? breaks.concat(null).map((b, k) => [[`a${k}`], k === 0 ? `${num(breaks[0])}명 미만` : b === null ? `${num(breaks[k - 1])}명 이상` : `${num(breaks[k - 1])}명~`])
      : C.LEVELS.map((l, k) => [[`c${2 * k}`, `c${2 * k + 1}`], `${l} ${k * 25}~${k * 25 + 25}`]);
    $('legend').replaceChildren(...[...items, [['none'], vol ? '미확인' : '미확인 / 비교 자료 부족']].map(([cls, label]) => {
      const s = el('span'); s.append(...cls.map(c => el('i', null, { class: c })), label); return s;
    }));
  }

  const NOTES = {
    popular: '그 지역의 평소보다 방문이 많은 순서입니다. 전국 방문자 수 순위가 아닙니다.',
    quiet: '그 지역의 평소보다 방문이 적은 순서입니다. 한적함을 보장하지는 않습니다.',
    hidden: 'AI 답변에 같은 시군구 이름이 나왔고, 이날 방문은 평소 하위 25% 이내인 곳입니다.',
    volume: '하루 외지인 방문자 추정값이 큰 순서입니다. 지도 색도 방문 규모로 바뀝니다.'
  };
  function renderRanking() {
    $('mode-note').textContent = unit === 'week' && mode === 'hidden'
      ? 'AI 답변에 같은 시군구 이름이 나왔고, 이 주의 방문 합계가 완성된 주 중 하위 25% 이내인 곳입니다.'
      : unit === 'week' && mode === 'volume'
        ? '한 주 외지인 방문자 추정값 합계가 큰 순서입니다. 지도 색도 방문 규모로 바뀝니다.'
        : NOTES[mode];
    const list = C.rank(rows, mode, names, aiUnits).slice(0, 10);
    if (!list.length) {
      const why = loading(day) ? '자료를 불러오는 중입니다.' : mode === 'hidden' && Object.keys(rows).length ? '이 기간에는 두 조건을 모두 만족하는 곳이 없습니다. 날짜를 옮겨 보세요.' : '이 기간에 비교할 수 있는 자료가 없습니다.';
      $('ranking').replaceChildren(el('li', why, { class: 'none' }));
      return;
    }
    $('ranking').replaceChildren(...list.map(r => {
      const li = el('li'), b = el('button', null, { type: 'button', 'data-code': r.code });
      b.append(el('b', r.name), el('span', mode === 'volume' ? `${num(r.value)}명` : `${C.level(r.pct)} · ${pctText(r.pct)}`));
      li.append(b); return li;
    }));
  }

  function renderDetail() {
    const c = rows[region], y = C.yearOf(day);
    $('region').value = region;
    if (document.activeElement !== $('region-search')) $('region-search').value = names[region];
    $('name').textContent = names[region];
    $('value').textContent = c ? `${unit === 'week' ? '한 주 합계 ' : ''}${c.plan ? '약 ' : ''}${num(c.value)}명` : '미확인';
    $('level').textContent = !c ? (loading(day) ? '자료를 불러오는 중입니다.' : unit === 'week' ? '완성된 주간 방문자 추정 자료 미확인. 0명을 뜻하지 않습니다.' : '방문자 추정 자료 미확인. 0명을 뜻하지 않습니다.')
      : unit === 'week' ? `평일 합계 ${num(c.weekdays)}명 · 주말 합계 ${num(c.weekend)}명 · 하루 평균 ${num(c.average)}명 · ${c.pct === null ? `완성된 주 ${c.n}주로 비교 자료 부족` : `${C.level(c.pct)} · 완성된 주 ${c.n}주 중 ${pctText(c.pct)}`}`
      : c.pct === null ? '방문 추정값은 있지만 비교할 확보일이 부족합니다.'
      : c.plan ? `${C.level(c.pct)} · 과거 ${c.n}일 평균 ${pctText(c.pct)}`
      : `${C.level(c.pct)} · 이 지역 ${y}년 확보 ${c.n}일 중 ${pctText(c.pct)}`;
    $('naver').href = 'https://map.naver.com/p/search/' + encodeURIComponent(names[region]);
    renderAnswer();
    if (!$('why-panel').hidden) renderWhy();
    renderHeat(); renderCompare(); renderWeekly();
  }

  // ---------- 왜 많았나/적었나 ----------
  // 연초·연말은 비교 기간이 해를 넘으므로 이웃 연도 파일까지 받은 뒤에 계산한다.
  const missingYears = d => [...new Set([-42, 0, 42].map(k => C.yearOf(C.addDays(d, k))))].filter(y => files[y] && !store[y]);
  const signed = n => `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
  const link = (text, href) => el('a', text, { href, target: '_blank', rel: 'noopener' });
  function part(kind, label, ...body) {
    const li = el('li', null, { class: kind });
    li.append(el('b', label), ...body.map(b => typeof b === 'string' ? el('p', b) : b));
    return li;
  }
  function eventPart(e) {
    const src = el('p', '출처: ');
    e.sources.forEach((s, i) => src.append(i ? ', ' : '', link(s.label, s.url), ` (${s.type === 'official' ? '공공기관' : '언론'})`));
    return part('fact', '확인된 일정', `${e.name}, ${C.label(e.start)} ~ ${C.label(e.end)}. ${e.about}.`, src,
      ...e.sources.filter(s => s.note).map(s => el('p', s.note, { class: 'meta' })));
  }
  function aiPart(e) {
    if (!e.genrank.length) return part('later', 'GenRank AI 추천', `검토한 질문의 저장된 GenRank 답변에서 ‘${e.name}’와 정확히 같은 이름은 미확인입니다.`);
    return part('later', `GenRank AI 추천 (${e.genrank[0].week} 주차 조사)`, ...e.genrank.map(g => {
      const p = el('p', `“${g.question}”에 AI ${g.models.length}종이 ‘${g.name}’ 언급: ${g.models.join(', ')} · ${g.week} 주차. `);
      p.append(link('GenRank 원문 답변', g.source));
      return p;
    }), el('p', 'GenRank에서 수집한 별도 주차의 AI 추천이며, 그날 방문이 늘거나 준 이유를 증명하지 않습니다.', { class: 'meta' }));
  }
  function regionAIPart() {
    if (!ai) return part('later', 'GenRank AI 지역 맥락', aiFailed ? 'GenRank 자료를 불러오지 못했습니다.' : 'GenRank 자료 확인 중입니다.');
    const hits = [];
    for (const t of Object.values(ai)) for (const e of t.entities) if (e.code === region && e.match === 'unit') hits.push([t, e]);
    if (!hits.length) return part('later', 'GenRank AI 지역 맥락', '저장된 질문에서 이 시군구와 정확히 연결되는 추천은 미확인입니다.');
    const refs = hits.sort((a, b) => b[1].models.length - a[1].models.length).slice(0, 3).map(([t, e]) => {
      const p = el('p', `“${t.question}”에서 ‘${e.name}’를 AI ${e.models.length}종이 언급 · ${t.week} 주차. `);
      p.append(link('GenRank 원문 답변', t.source));
      return p;
    });
    return part('later', 'GenRank AI 지역 맥락 (일자별 원인 미확인)', ...refs,
      el('p', '이 답변은 장소에 대한 추천 맥락입니다. GenRank 읽기 API에서 해당 날짜의 증감 원인을 새로 질문할 수 없으며, 실제 방문 이유를 증명하지 않습니다.', { class: 'meta' }));
  }
  function renderAnswer() {
    if (unit === 'week') {
      const c = rows[region], start = C.weekStart(day), end = C.addDays(start, 6);
      const known = events.filter(e => e.code === region && e.start <= end && e.end >= start);
      const lead = loading(day) ? '주간 방문자 자료를 불러오는 중입니다.'
        : !c ? '이 주의 방문자 합계는 미확인이라 많았는지 적었는지 알 수 없습니다. 0명이라는 뜻이 아닙니다.'
        : c.pct === null ? `한 주 추정 방문자 합계는 ${num(c.value)}명이지만 완성된 비교 주가 부족합니다. 방문 이유는 확인되지 않았습니다.`
        : `한 주 추정 방문자 합계는 ${num(c.value)}명으로, 완성된 ${c.n}주 중 ${pctText(c.pct)}입니다. 방문이 많거나 적었던 이유는 확인되지 않았습니다.`;
      const items = [];
      if (c) items.push(part('stat', '계산한 값', `월~일 합계 ${num(c.value)}명. ${c.pct === null ? `완성된 ${c.n}주로 백분위를 계산하기에는 부족합니다.` : `월요일이 속한 해의 완성된 ${c.n}주를 비교한 ${pctText(c.pct)}입니다.`}`, link('한국관광공사 방문자 데이터 출처', 'https://www.data.go.kr/data/15101972/openapi.do')));
      items.push(...known.map(eventPart));
      if (known.length) items.push(part('guess', '이유', '확인된 일정이 이 주와 겹치지만, 이 일정이 방문 합계에 영향을 주었는지는 확인되지 않았습니다.'));
      items.push(...known.map(aiPart));
      if (!known.length) items.push(regionAIPart());
      const ul = el('ul'); ul.append(...items);
      $('answer').replaceChildren(el('h3', '왜 많았나, 왜 적었나'), el('p', lead, { class: 'lead' }), ul,
        el('p', `행사 목록은 ${events.length}건만 검토한 일부입니다. 목록에 없다고 행사가 없었다는 뜻은 아닙니다.`, { class: 'meta' }));
      $('brief').textContent = `${names[region]}: ${lead}`;
      return;
    }
    const waiting = isPlan(day) ? [] : missingYears(day), items = [];
    let title = '왜 많았나, 왜 적었나', lead, brief = null;
    if (waiting.length) {
      lead = waiting.some(y => failed.has(y)) ? '비교할 자료를 불러오지 못해 이유를 설명할 수 없습니다. 새로고침해 주세요.' : '비교할 자료를 불러오는 중입니다.';
    } else {
      const x = C.explain(store, day, region, events, years), w = `${C.WEEK[C.weekday(day)]}요일`;
      const known = x.after ? [x.after.event] : x.during, on = x.during.map(e => `‘${e.name}’`).join(', ');
      if (x.status === 'plan') lead = '아직 방문 결과가 없는 날짜라 많거나 적었던 이유도 없습니다. 위 수치는 과거 평균 참고값입니다.';
      else if (x.status === 'missing') lead = '이 날짜의 방문자 자료가 없어 많았는지 적었는지 알 수 없습니다. 0명이라는 뜻이 아닙니다.';
      else if (x.status === 'zerobase') lead = `추정 방문자는 ${num(x.value)}명, 비교 ${x.n}일 중간값은 0명입니다. 기준값이 0이라 증감률을 계산할 수 없습니다.`;
      else if (x.status === 'nobase') lead = `추정 방문자는 ${num(x.value)}명이지만, 비교할 같은 요일 자료가 ${x.n}일뿐이라 평소보다 많았는지 판단하지 않았습니다.`;
      else {
        const more = `평소 ${w}보다 ${Math.round(Math.abs(x.diff))}% ${x.diff > 0 ? '많았습니다' : '적었습니다'}.`;
        title = { high: '왜 많았나?', low: '왜 적었나?', similar: '평소와 비슷한 날' }[x.dir];
        items.push(part('stat', '계산한 값', `추정 방문자 ${num(x.value)}명. 앞뒤 6주 ${w} ${x.n}일의 중간값 ${num(x.median)}명과 비교해 ${signed(x.diff)}입니다. 이 지역의 알려진 행사일은 비교에서 뺐습니다.`, link('한국관광공사 방문자 데이터 출처', 'https://www.data.go.kr/data/15101972/openapi.do')));
        if (x.reason === 'similar') lead = `평소 ${w}과 비슷했습니다(${signed(x.diff)}).${on ? ` ${on} 기간이었습니다.` : ''}`;
        else if (x.reason === 'event') lead = `${more} ${on} 기간이었고, 이 행사가 이유였을 수 있습니다.`;
        else if (x.reason === 'after') {
          const { event, days, ref } = x.after;
          brief = `${more} ‘${event.name}’ 종료 ${days}일 뒤입니다.`;
          lead = `${brief} 행사가 끝난 것이 이유인지는 확인되지 않았습니다.`;
          if (ref) items.push(part('stat', '행사 중 같은 요일과 비교', `${C.label(ref.date)} ${num(ref.value)}명, 이날 ${num(x.value)}명으로 ${signed(ref.diff)} 차이입니다.`));
        } else {
          lead = `${more} 정확한 이유는 알 수 없습니다.`;
          items.push(part('guess', '이유', on ? `${on} 기간이었지만 방문은 평소보다 적었습니다. 적었던 이유를 보여 주는 자료는 없습니다.`
            : '검토한 행사 목록에 이 날짜와 맞는 행사가 없습니다. 날씨, 단풍, 연휴는 근거 자료가 없어 추측하지 않습니다.'));
        }
      }
      items.push(...known.map(eventPart));
      if (x.reason === 'event') items.push(part('guess', '추정', '행사 기간과 방문 증가가 겹칩니다. 방문 자료에는 방문 목적이 없어 행사 때문이라고 확정할 수 없고, 다른 이유가 함께 있었을 수도 있습니다.'));
      items.push(...known.map(aiPart));
      if (!known.length && ['ok', 'nobase', 'zerobase'].includes(x.status)) items.push(regionAIPart());
    }
    const out = [el('h3', title), el('p', lead, { class: 'lead' })];
    if (items.length) { const ul = el('ul'); ul.append(...items); out.push(ul); }
    out.push(el('p', `행사 목록은 ${events.length}건만 검토한 일부입니다. 목록에 없다고 행사가 없었다는 뜻은 아닙니다.`, { class: 'meta' }));
    $('answer').replaceChildren(...out);
    $('brief').textContent = `${names[region]}: ${brief || lead}`;
  }

  // ---------- 왜 이 색? ----------
  function renderWhy() {
    const box = $('why-visit'), c = rows[region], y = C.yearOf(day), out = [];
    if (unit === 'week') {
      if (!c) out.push(el('p', loading(day) ? '주간 자료를 불러오는 중입니다.' : '월~일 중 하루 이상 자료가 없어 이 주의 합계는 미확인입니다. 방문자가 0명이라는 뜻이 아닙니다.'));
      else if (c.pct === null) out.push(el('p', `완성된 주가 ${c.n}주라 백분위를 계산하기에 부족해 회색입니다. 비교에는 최소 10주가 필요합니다.`));
      else {
        out.push(el('p', `${names[region]}의 월요일 기준 ${C.yearOf(c.start)}년 완성된 ${c.n}주를 비교한 결과, 이 주 합계 ${num(c.value)}명은 ${pctText(c.pct)}이며 ‘${C.level(c.pct)}’ 색입니다.`));
        out.push(scale(c.pct));
      }
    } else if (!c) {
      const dayHas = Object.keys(rows).length > 0;
      out.push(el('p', loading(day) ? '자료를 불러오는 중입니다.'
        : broken(day) ? '자료 파일을 불러오지 못해 회색으로 표시했습니다.'
        : isPlan(day) ? '회색입니다. 2025·2026년 같은 시기, 같은 요일의 자료가 두 개 미만이라 참고값을 만들지 않았습니다.'
        : dayHas ? '회색입니다. 이날 다른 지역 자료는 있지만, 이 시군구 코드와 정확히 일치하는 자료가 없습니다. 미공개인지 행정구역 코드가 바뀐 것인지는 확인되지 않았습니다.'
        : '회색입니다. 이 날짜는 수집해 둔 방문자 자료의 범위 밖입니다.'));
      out.push(el('p', '방문자가 0명이라는 뜻이 아닙니다.'));
    } else if (c.plan) {
      out.push(el('p', c.pct === null ? '과거 표본은 있지만 상대 비교에 필요한 확보일이 부족해 회색입니다.'
        : `과거 ${c.samples.filter(s => s.pct !== null).length}일의 백분위를 평균하면 ${Math.round(c.pct)}이고, ‘${C.level(c.pct)}’ 구간의 색입니다.`));
      const ul = el('ul');
      for (const s of c.samples) ul.append(el('li', `${C.label(s.date)}: ${num(s.value)}명${s.pct === null ? ', 백분위 없음' : `, ${pctText(s.pct)}`}`));
      out.push(ul, el('p', '2027년 실측이나 예보가 아닙니다.', { class: 'meta' }));
    } else {
      const vals = Object.values(store[y]).map(r => r[region]).filter(Boolean).map(r => r[0]).sort((a, b) => a - b);
      const less = vals.filter(v => v < c.value).length, more = vals.filter(v => v > c.value).length;
      if (c.pct === null) out.push(el('p', `${y}년 확보일이 ${vals.length}일뿐이라 회색입니다. 비교에는 최소 30일이 필요합니다.`));
      else {
        out.push(el('p', `${names[region]}의 ${y}년 확보 ${vals.length}일을 서로 비교했습니다. 이날보다 방문이 적은 날이 ${less}일, 많은 날이 ${more}일이라 백분위 ${Math.round(c.pct)}, ‘${C.level(c.pct)}’ 색입니다.`));
        out.push(scale(c.pct));
        out.push(el('p', `이 지역의 중간값은 하루 ${num((vals[Math.floor((vals.length-1)/2)] + vals[Math.floor(vals.length/2)]) / 2)}명, 이날은 ${num(c.value)}명입니다. 다른 지역과 견준 값이 아닙니다.`));
      }
    }
    if (c && mode === 'volume') out.unshift(el('p', `지금 지도는 방문 규모 보기라, 추정 ${num(c.value)}명이 속한 구간의 파란색입니다. 아래는 기본 온도 색의 이유입니다.`));
    box.replaceChildren(...out);
    renderWhyAI();
  }
  function scale(p) {
    const s = svg('svg', { viewBox: '0 0 320 34', class: 'scale', role: 'img', 'aria-label': `0에서 100 중 ${Math.round(p)}` });
    for (let k = 0; k < 8; k++) s.append(svg('rect', { x: k * 40, y: 10, width: 40, height: 10, 'data-s': k }));
    const x = Math.min(316, Math.max(4, p * 3.2));
    s.append(svg('path', { d: `M${x} 10l-5 -8h10z`, fill: '#14231b' }), svg('text', { x: 0, y: 31 }, '한산'), svg('text', { x: 320, y: 31, 'text-anchor': 'end' }, '높음'));
    return s;
  }
  function renderWhyAI() {
    const box = $('why-ai');
    if (!ai) { box.replaceChildren(el('p', aiFailed ? 'AI 자료를 불러오지 못했습니다.' : 'AI 자료를 불러오는 중입니다.')); return; }
    const unit = [], place = [];
    for (const t of Object.values(ai)) for (const e of t.entities) if (e.code === region) (e.match === 'unit' ? unit : place).push([t, e]);
    const item = ([t, e]) => {
      const li = el('li');
      li.append(el('b', e.name), `: “${t.question}”에 AI ${e.models.length}종이 언급`);
      li.append(el('span', `${e.models.join(', ')} · ${t.week} 주차`, { class: 'meta' }));
      if (e.tags.length) li.append(el('span', `이름과 함께 나온 말: ${e.tags.join(', ')}`, { class: 'meta' }));
      if (e.domains.length) li.append(el('span', `답변 전체가 인용한 곳: ${e.domains.slice(0, 4).join(', ')}${e.domains.length > 4 ? ` 외 ${e.domains.length - 4}곳` : ''}`, { class: 'meta' }));
      li.append(el('a', 'GenRank 원문 답변', { href: t.source, target: '_blank', rel: 'noopener' }));
      return li;
    };
    const out = [];
    if (unit.length) { const ul = el('ul'); ul.append(...unit.map(item)); out.push(el('p', '같은 시군구 이름으로 언급됐습니다.'), ul); }
    else out.push(el('p', '이 시군구와 정확히 연결되는 AI 추천은 미확인입니다.'));
    if (place.length) { const ul = el('ul'); ul.append(...place.map(item)); out.push(el('p', '지역 이름이 붙은 장소·행사 언급입니다. 시군구 전체를 추천한 것은 아닙니다.'), ul); }
    if (unit.length || place.length) out.push(el('p', '함께 나온 말은 자동으로 뽑은 키워드입니다. 이날 방문이 많거나 적은 원인을 뜻하지 않습니다.', { class: 'meta' }));
    box.replaceChildren(...out);
  }

  // ---------- 달력·비교 ----------
  const cellX = d => 26 + (d - 1) * 10, cellY = m => (m - 1) * 12;
  function renderHeat() {
    const y = C.yearOf(day), key = `${y}/${region}`;
    if (key !== heatKey) {
      heatKey = key;
      const out = [];
      for (let m = 1; m <= 12; m++) out.push(svg('text', { x: 0, y: cellY(m) + 9 }, `${m}월`));
      for (let i = 0; i < C.daysInYear(y); i++) {
        const d = C.fromIndex(y, i), c = get(d, region), s = c ? C.shade(c.pct) : null;
        const r = svg('rect', { x: cellX(+d.slice(8)), y: cellY(+d.slice(5, 7)), width: 9, height: 11, class: 'cell', 'data-day': d });
        if (s !== null) r.setAttribute('data-s', s);
        r.append(svg('title', {}, `${C.label(d)} ${c && c.pct !== null ? `${C.level(c.pct)}, ${pctText(c.pct)}` : '미확인'}`));
        out.push(r);
      }
      out.push(svg('rect', { class: 'now', id: 'now', width: 11, height: 13 }));
      $('heat').replaceChildren(...out);
      $('heat-title').textContent = `${y}년 온도 달력${y === planYear ? ' (과거 평균 참고값)' : ''}`;
    }
    $('now').setAttribute('x', cellX(+day.slice(8)) - 1);
    $('now').setAttribute('y', cellY(+day.slice(5, 7)) - 1);
  }
  function renderCompare() {
    const box = $('compare'), q = $('quieter');
    if (!isPlan(day) && years.includes(C.yearOf(day) - 1)) {
      const l = C.lastYear(store, day, region), ly = C.yearOf(day) - 1;
      const none = !files[ly] || store[ly] ? '미확인' : failed.has(ly) ? '불러오지 못함' : '불러오는 중';
      const text = c => c ? `${num(c[0])}명${c[1] === null ? '' : ` · ${C.level(c[1])}`}` : none;
      const pairs = [[C.label(l.near.date), text(l.near.cell), '작년 같은 요일'], [C.label(l.same.date), text(l.same.cell), '작년 같은 날짜']];
      if (l.near.date === l.same.date) pairs.pop();
      box.replaceChildren(...pairs.flatMap(([d, v, k]) => [el('dt', `${k}, ${d}`), el('dd', v)]));
    } else box.replaceChildren();
    const b = C.quieter(store, day, region, years);
    if (b) {
      const go = el('button', `${C.label(b.date)}로 이동`, { type: 'button', 'data-day': b.date });
      q.replaceChildren(`${isPlan(day) ? '앞뒤 7일 중 더 여유로운 과거 기반 참고 후보' : '앞뒤 7일 중 더 여유로웠던 날'}: ${pctText(b.pct)} `, go);
    } else q.replaceChildren();
  }
  function renderWeekly() {
    const y = C.yearOf(day), series = C.weeklySeries(store, y, region);
    const max = Math.max(0, ...series.filter(w => w.cell).map(w => w.cell.value));
    const width = 324 / Math.max(1, series.length);
    const bars = [];
    series.forEach((w, i) => {
      if (!w.cell) return;
      const h = max ? w.cell.value / max * 90 : 0;
      const r = svg('rect', { x: i * width, y: 95 - h, width: Math.max(1, width - 1), height: h, class: 'bar' });
      r.append(svg('title', {}, `${weekLabel(w.start)}: ${num(w.cell.value)}명${w.cell.pct === null ? ', 백분위 미확인' : `, ${pctText(w.cell.pct)}`}`));
      bars.push(r);
    });
    $('weekly-chart').replaceChildren(...bars);
    $('weekly-chart').setAttribute('aria-label', `${y}년 월요일 기준 주간 방문 합계. 자세한 내용은 아래 텍스트 목록 참조`);
    $('weekly-text').replaceChildren(...series.map(w => el('li', `${weekLabel(w.start)}: ${w.cell ? `${num(w.cell.value)}명 · ${w.cell.pct === null ? '백분위 미확인' : pctText(w.cell.pct)}` : '미확인'}`)));

    const other = $('compare-region').value;
    $('compare-name-a').textContent = other ? names[region] : '';
    $('compare-name-b').textContent = other ? names[other] : '';
    if (!other || !Object.hasOwn(pathOf, other)) {
      $('weekly-comparison').replaceChildren();
      $('period-total').textContent = '';
      return;
    }
    const otherSeries = C.weeklySeries(store, y, other);
    $('weekly-comparison').replaceChildren(...series.map((w, i) => {
      const tr = el('tr');
      tr.append(el('th', weekLabel(w.start), { scope: 'row' }),
        el('td', w.cell ? `${num(w.cell.value)}명` : '미확인'),
        el('td', otherSeries[i].cell ? `${num(otherSeries[i].cell.value)}명` : '미확인'));
      return tr;
    }));
    const start = `${y}-01-01`, end = `${y}-12-31`;
    const a = C.periodTotal(store, start, end, region), b = C.periodTotal(store, start, end, other);
    const totalText = value => value === null ? '미확인' : `${num(value)}명`;
    $('period-total').textContent = `${y}년 1월 1일~12월 31일 합계: ${names[region]} ${totalText(a)} · ${names[other]} ${totalText(b)}. 하루라도 결측이면 미확인입니다.`;
  }

  function renderTopic() {
    if (!ai) return;
    const t = ai[$('topic').value];
    $('ai-meta').textContent = `${t.week} 주차 · “${t.question}”`;
    $('ai-source').href = t.source;
    $('ai-list').replaceChildren(...t.entities.slice(0, 8).map(e => {
      const li = el('li');
      li.append(e.code ? el('button', e.name, { type: 'button', 'data-code': e.code }) : el('b', e.name));
      li.append(el('span', `AI ${e.models.length}종 · ${e.match === 'unit' ? names[e.code] : e.match === 'place' ? `${names[e.code]}의 장소·행사` : '시군구 연결 미확인'}`));
      return li;
    }));
  }

  // ---------- 재생 ----------
  function stop() {
    clearTimeout(timer); timer = null;
    $('play').textContent = '▶ 재생'; $('play').setAttribute('aria-pressed', 'false');
    $('status').setAttribute('aria-live', 'polite');
  }
  function step() {
    const y = C.yearOf(day), i = C.dayIndex(day);
    if (i + 1 >= C.daysInYear(y)) { stop(); return; }
    setDay(C.fromIndex(y, i + 1));
    timer = setTimeout(step, +$('speed').value);
  }
  function play() {
    const y = C.yearOf(day);
    if (C.dayIndex(day) + 1 >= C.daysInYear(y)) setDay(C.fromIndex(y, 0));
    $('play').textContent = 'Ⅱ 정지'; $('play').setAttribute('aria-pressed', 'true');
    $('status').setAttribute('aria-live', 'off');  // 재생 중 화면낭독기에 매일 읽히지 않게 한다
    timer = setTimeout(step, +$('speed').value);
  }

  // ---------- 확대·이동 ----------
  const full = boot.box, map = $('map');
  let view = [...full];
  function setView(x, y, w) {
    w = Math.min(full[2], Math.max(full[2] / 12, w));
    const h = w * full[3] / full[2];
    view = [Math.min(full[0] + full[2] - w, Math.max(full[0], x)), Math.min(full[1] + full[3] - h, Math.max(full[1], y)), w, h];
    map.setAttribute('viewBox', view.map(n => Math.round(n * 10) / 10).join(' '));
    map.classList.toggle('zoomed', w < full[2] * 0.999);
    $('zoom-in').disabled = w <= full[2] / 12 * 1.001;
    $('zoom-out').disabled = $('zoom-reset').disabled = w >= full[2] * 0.999;
  }
  function zoom(f, at) {
    const [cx, cy] = at || [view[0] + view[2] / 2, view[1] + view[3] / 2], w = Math.min(full[2], Math.max(full[2] / 12, view[2] / f)), k = w / view[2];
    setView(cx - (cx - view[0]) * k, cy - (cy - view[1]) * k, w);
  }
  function center(code) { const b = pathOf[code].getBBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }
  function point(e) { const m = map.getScreenCTM().inverse(); return [e.clientX * m.a + m.e, e.clientY * m.d + m.f]; }
  const fingers = new Map();
  let dragged = false;
  map.addEventListener('pointerdown', e => { if (!fingers.size) dragged = false; fingers.set(e.pointerId, e); });
  addEventListener('pointermove', e => {
    const old = fingers.get(e.pointerId);
    if (!old) return;
    const other = [...fingers.values()].find(f => f.pointerId !== e.pointerId);
    if (other) {
      const dist = a => Math.hypot(a.clientX - other.clientX, a.clientY - other.clientY);
      dragged = true;
      if (dist(old) > 0) zoom(dist(e) / dist(old), point({ clientX: (e.clientX + other.clientX) / 2, clientY: (e.clientY + other.clientY) / 2 }));
    } else {
      if (!dragged && Math.hypot(e.clientX - old.clientX, e.clientY - old.clientY) < 6) return;
      dragged = true;
      const a = point(old), b = point(e);
      setView(view[0] + a[0] - b[0], view[1] + a[1] - b[1], view[2]);
    }
    fingers.set(e.pointerId, e);
  });
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => fingers.delete(e.pointerId));
  $('zoom-in').addEventListener('click', () => zoom(1.8, view[2] >= full[2] * 0.999 ? center(region) : null));
  $('zoom-out').addEventListener('click', () => zoom(1 / 1.8));
  $('zoom-reset').addEventListener('click', () => setView(...full));

  // ---------- 입력 ----------
  $('slider').addEventListener('input', e => { if (timer) stop(); setDay(C.fromIndex(C.yearOf(day), +e.target.value)); });
  $('date').addEventListener('input', e => { if (e.target.value) { if (timer) stop(); setDay(e.target.value); } });
  $('years').addEventListener('change', e => setDay(C.inYear(day, +e.target.value)));
  $('modes').addEventListener('change', e => { mode = e.target.value; schedule(); });
  $('units').addEventListener('change', e => {
    if (e.target.name !== 'unit' || !['day', 'week'].includes(e.target.value)) return;
    unit = e.target.value; ensureYears(day); schedule();
  });
  $('region').addEventListener('change', e => setRegion(e.target.value));
  function searchRegion() {
    const value = $('region-search').value.trim();
    const code = codes.find(c => names[c] === value);
    if (code) setRegion(code);
  }
  $('region-search').addEventListener('input', searchRegion);
  $('region-search').addEventListener('change', searchRegion);
  $('compare-region').addEventListener('change', schedule);
  $('topic').addEventListener('change', renderTopic);
  $('play').addEventListener('click', () => timer ? stop() : play());
  $('why').addEventListener('click', () => {
    const open = $('why-panel').hidden;
    $('why-panel').hidden = !open; $('why').setAttribute('aria-expanded', open);
    $('why').textContent = open ? '이유 닫기' : '왜 이 색?';
    if (open) renderWhy();
  });
  for (const id of ['ranking', 'ai-list']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-code]'); if (b) setRegion(b.dataset.code, true); });
  for (const id of ['heat', 'quieter']) $(id).addEventListener('click', e => { const b = e.target.closest('[data-day]'); if (b) { if (timer) stop(); setDay(b.dataset.day); } });

  map.addEventListener('click', e => { const p = e.target.closest('path'); if (p && !dragged) { focusPath(p); setRegion(p.id.slice(1)); } });
  map.addEventListener('pointerover', e => { const p = e.target.closest('path'); if (p) { hoverCode = p.id.slice(1); renderHover(); } });
  map.addEventListener('pointerleave', () => { hoverCode = null; renderHover(); });
  map.addEventListener('focusin', e => { const p = e.target.closest('path'); if (p) { hoverCode = p.id.slice(1); renderHover(); } });
  $('detail-jump').addEventListener('click', () => { $('detail').scrollIntoView({block:'start'}); $('detail').focus({preventScroll:true}); });
  function focusPath(p) { for (const q of paths) q.setAttribute('tabindex', q === p ? 0 : -1); p.focus({ preventScroll: true }); }
  map.addEventListener('keydown', e => {
    const p = e.target.closest('path'); if (!p) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setRegion(p.id.slice(1)); return; }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    const [x, y] = center(p.id.slice(1));
    let best = null, score = Infinity;
    for (const code of codes) {
      const [a, b] = center(code), along = (a - x) * dir[0] + (b - y) * dir[1], across = Math.abs((a - x) * dir[1]) + Math.abs((b - y) * dir[0]);
      if (along > 0.5 && along + across * 2 < score) { score = along + across * 2; best = code; }
    }
    if (best) focusPath(pathOf[best]);
  });

  // ---------- 공유 ----------
  function shareUrl() {
    const u = new URL(location.href);
    u.search = ''; u.hash = '';
    u.searchParams.set('date', day); u.searchParams.set('region', region);
    if (mode !== 'popular') u.searchParams.set('mode', mode);
    if (unit === 'week') u.searchParams.set('view', 'week');
    return u.href;
  }
  $('share').addEventListener('click', async () => {
    const b = $('share');
    try { await navigator.clipboard.writeText(shareUrl()); b.textContent = '링크를 복사했습니다'; }
    catch { window.prompt('이 주소를 복사하세요', shareUrl()); }
    setTimeout(() => { b.textContent = '이 날짜·지역 링크 복사'; }, 2000);
  });
  function readUrl() {
    const q = new URLSearchParams(location.search), d = q.get('date'), r = q.get('region'), m = q.get('mode');
    if (C.parse(d) !== null && allYears.includes(C.yearOf(d))) day = d;
    if (Object.hasOwn(names, r) && Object.hasOwn(pathOf, r)) region = r;
    if (Object.hasOwn(NOTES, m)) { mode = m; for (const x of document.querySelectorAll('input[name=mode]')) x.checked = x.value === m; }
    if (q.get('view') === 'week') unit = 'week';
    for (const x of document.querySelectorAll('input[name=unit]')) x.checked = x.value === unit;
  }

  readUrl();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) $('speed').value = '600';
  $('months').replaceChildren(...Array.from({ length: 12 }, (_, m) => el('span', `${m + 1}월`)));
  $('region-list').replaceChildren(...codes.map(code => el('option', null, { value: names[code] })));
  $('compare-region').append(...codes.map(code => el('option', names[code], { value: code })));
  setView(...full);
  for (const q of paths) q.setAttribute('tabindex', q === pathOf[region] ? 0 : -1);
  render();
  loadAI();
  // 보고 있는 연도를 먼저, 나머지는 이어서 받는다.
  const first = neededYears(day);
  Promise.all(first.filter(y => files[y]).map(loadYear)).then(() => years.filter(y => files[y] && !first.includes(y)).forEach(loadYear));
})();
