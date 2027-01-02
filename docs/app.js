/* 여행온도 365 화면. 빌드된 같은 폴더의 파일만 읽고 외부 API는 호출하지 않는다. */
(() => {
  const C = Core, $ = id => document.getElementById(id);
  const boot = JSON.parse($('boot').textContent);
  const { years, planYear, files, events } = boot;
  const breaks = () => unit === 'week' ? boot.weeklyBreaks : boot.breaks;  // 주간 합계는 하루 구간으로 나누지 않는다
  const allYears = [...years, planYear];
  const paths = [...document.querySelectorAll('#map path')];
  const codes = paths.map(p => p.id.slice(1));
  const pathOf = Object.fromEntries(paths.map(p => [p.id.slice(1), p]));
  const names = Object.fromEntries([...$('region').options].map(o => [o.value, o.textContent]));
  const store = {}, failed = new Set(), requested = new Set();
  let ai = null, aiFailed = false;
  let day = boot.defaultDate, region = boot.defaultRegion, mode = 'popular', unit = 'day';
  let rows = {}, timer = null, frame = 0, urlTimer = 0, heatKey = '', weeklyKey = '', hoverCode = null;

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
  const pending = y => files[y] && !store[y] && !failed.has(y);
  // 주의 기준 연도는 월요일이 속한 해다. 첫 자료보다 앞선 주는 첫 해의 차트·슬라이더에 둔다.
  const weekYear = d => Math.max(years[0], C.yearOf(C.weekStart(d)));
  const viewYear = d => unit === 'week' ? weekYear(d) : C.yearOf(d);
  const weekSpan = d => { const start = C.weekStart(d); return [C.yearOf(start), C.yearOf(C.addDays(start, 6))]; };
  // 주간 백분위는 그 해 마지막 주가 다음 해로 넘어가므로 두 해가 필요하다.
  const neededYears = d => unit === 'week' ? [weekYear(d), weekYear(d) + 1] : isPlan(d) ? years : [C.yearOf(d)];
  const nearYears = d => [-42, 0, 42].map(k => C.yearOf(C.addDays(d, k)));
  const loading = d => neededYears(d).some(pending);
  const broken = d => (unit === 'week' ? weekSpan(d) : neededYears(d)).some(y => failed.has(y));
  const weekGap = d => weekSpan(d).some(y => failed.has(y)) ? '불러오지 못함' : weekSpan(d).some(pending) ? '불러오는 중' : '미확인';
  // 슬라이더 한 칸은 일별 보기에서 하루, 주간 보기에서 한 주(월요일)다.
  const stepCount = y => unit === 'week' ? C.weeksInYear(y).length : C.daysInYear(y);
  const stepDay = (y, i) => unit === 'week' ? C.weeksInYear(y)[i] : C.fromIndex(y, i);
  const stepOf = d => unit === 'week' ? C.weeksInYear(viewYear(d)).indexOf(C.weekStart(d)) : C.dayIndex(d);
  // 방문 주간은 월요일, GenRank 한국어판은 일요일에 시작한다.
  const aiWeek = () => {
    const anchor = unit === 'week' ? C.weekStart(day) : day;
    return C.addDays(anchor, -C.weekday(anchor));
  };
  const selectedTopics = () => Object.values(ai || {}).filter(t => t.week === aiWeek());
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
    heatKey = weeklyKey = '';
    render();
  }
  const fetchYears = d => [...new Set([...neededYears(d), ...nearYears(d), weekYear(d), weekYear(d) + 1])].filter(y => files[y]);
  function ensureYears(d) { fetchYears(d).forEach(loadYear); }
  async function loadAI() {
    try {
      const res = await fetch('genrank.json');
      if (!res.ok) throw Error(res.status);
      ai = await res.json();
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
    const y = viewYear(day), stepLabel = unit === 'week' ? `${weekLabel(C.weekStart(day))} 한 주` : C.label(day);
    rows = unit === 'week' ? C.weeklySnapshot(store, day, codes) : C.snapshot(store, day, codes, years);
    $('slider').max = stepCount(y) - 1;
    $('slider').value = Math.max(0, stepOf(day));
    $('slider').setAttribute('aria-label', unit === 'week' ? '1년 중 주' : '1년 중 날짜');
    $('slider').setAttribute('aria-valuetext', stepLabel);
    if (document.activeElement !== $('date') || $('date').validity.valid) $('date').value = day;
    $('day-label').textContent = stepLabel;
    $('kind').textContent = unit === 'week'
      ? (rows[region] ? '완성된 월~일 방문자 추정값 합계' : broken(day) ? '주간 자료를 불러오지 못했습니다.' : loading(day) ? '주간 자료를 불러오는 중입니다.' : '이 지역의 완성된 주간 자료는 미확인입니다.')
      : isPlan(day) ? '과거 같은 시기 평균으로 본 참고값, 실측 아님' : '';
    for (const r of document.querySelectorAll('input[name=year]')) r.checked = +r.value === y;
    for (const r of document.querySelectorAll('input[name=unit]')) r.checked = r.value === unit;
    const aiUnits = mode === 'hidden'
      ? new Set(selectedTopics().flatMap(t => t.entities.filter(e => e.match === 'unit').map(e => e.code))) : null;
    renderMap(aiUnits); renderRanking(aiUnits); renderDetail();
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => history.replaceState(null, '', shareUrl()), 300);
  }

  function renderMap(aiUnits) {
    const vol = mode === 'volume' && breaks().length > 0;
    const hits = mode === 'hidden' ? new Set(C.rank(rows, 'hidden', names, aiUnits).map(r => r.code)) : null;
    $('map').classList.toggle('candidates', !!(hits && hits.size));
    for (let k = 0; k < paths.length; k++) {
      const p = paths[k], c = rows[codes[k]];
      const s = c && !vol ? C.shade(c.pct) : null, v = c && vol ? C.absStep(c.value, breaks()) : null;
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
    const cuts = vol ? breaks() : null;
    if (legendFor === (cuts || 'temperature')) return;
    legendFor = cuts || 'temperature';
    const items = vol
      ? cuts.concat(null).map((b, k) => [[`a${k}`], k === 0 ? `${num(cuts[0])}명 미만` : b === null ? `${num(cuts[k - 1])}명 이상` : `${num(cuts[k - 1])}명~`])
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
  function renderRanking(aiUnits) {
    $('mode-note').textContent = unit === 'week' && mode === 'hidden'
      ? 'AI 답변에 같은 시군구 이름이 나왔고, 이 주의 방문 합계가 완성된 주 중 하위 25% 이내인 곳입니다.'
      : unit === 'week' && mode === 'volume'
        ? '한 주 외지인 방문자 추정값 합계가 큰 순서입니다. 지도 색도 한 주 합계 규모로 바뀝니다.'
        : NOTES[mode];
    const list = C.rank(rows, mode, names, aiUnits).slice(0, 10);
    if (!list.length) {
      const why = loading(day) ? '자료를 불러오는 중입니다.' : broken(day) ? '자료를 불러오지 못했습니다. 새로고침해 주세요.' : mode === 'hidden' && !selectedTopics().length ? aiStatus([]) : mode === 'hidden' && Object.keys(rows).length ? '이 기간에는 두 조건을 모두 만족하는 곳이 없습니다. 날짜를 옮겨 보세요.' : '이 기간에 비교할 수 있는 자료가 없습니다.';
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
    $('level').textContent = !c ? (broken(day) ? '자료를 불러오지 못했습니다. 0명을 뜻하지 않습니다.' : loading(day) ? '자료를 불러오는 중입니다.' : unit === 'week' ? '완성된 주간 방문자 추정 자료 미확인. 0명을 뜻하지 않습니다.' : '방문자 추정 자료 미확인. 0명을 뜻하지 않습니다.')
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
  const missingYears = d => nearYears(d).filter(y => files[y] && !store[y]);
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
  // 저장본의 위치 목록은 모델과 짝지어져 있지 않고 작은 순으로 정렬돼 있다.
  const positionText = e => e.positions && e.positions.length ? `답변 속 등장 위치: ${e.positions.join(', ')}번째 (작은 순, 공식 순위 아님)` : '';
  // evidence = [{model, position, text, source}]: 원문 주소가 GenRank인 것만 답변 일부로 보여 준다.
  function aiDetail(e) {
    const out = positionText(e) ? [el('p', positionText(e), { class: 'meta' })] : [];
    for (const v of (Array.isArray(e.evidence) ? e.evidence : []).filter(v => v && typeof v.text === 'string' && v.text.trim() && /^https:\/\/www\.genrank\.com\//.test(v.source)).slice(0, 2)) {
      const p = el('p', `답변 일부${v.model ? ` (${v.model})` : ''}: “${v.text}” `, { class: 'meta' });
      p.append(link('출처', v.source));
      out.push(p);
    }
    return out;
  }
  function aiStatus(topics) {
    const scope = `${aiWeek()} 주차`;
    if (!ai) return aiFailed ? `${scope} GenRank 자료를 불러오지 못했습니다.` : `${scope} GenRank 자료 확인 중입니다.`;
    return topics.length ? `${scope} 저장 답변에서 이 지역 추천은 미확인입니다.` : `${scope} 관측 자료 미확인${unit === 'week' ? ' (선택 주의 월요일 기준)' : ''}입니다.`;
  }
  function recommendationPart(known) {
    const topics = selectedTopics(), hits = [];
    for (const t of topics) for (const e of t.entities) {
      if (e.code === region || known.some(event =>
        event.genrank.some(g => g.source === t.source && g.week === t.week && g.name === e.name))) hits.push([t, e]);
    }
    if (!hits.length) return part('later', 'GenRank AI 추천', aiStatus(topics));
    const refs = hits.sort((a, b) => b[1].models.length - a[1].models.length).slice(0, 3).flatMap(([t, e]) => {
      const p = el('p', `“${t.question}”에서 ‘${e.name}’ 언급 · ${e.models.join(', ')} (${t.week} 주차). `);
      p.append(link('GenRank 원문 답변', t.source));
      return [p, ...aiDetail(e), el('p', e.tags.length ? `답변 키워드: ${e.tags.join(', ')}` : '저장된 추천 이유 키워드가 없습니다.', { class: 'meta' })];
    });
    return part('later', `GenRank AI 추천 · ${aiWeek()} 주차${unit === 'week' ? ' (선택 주의 월요일 기준)' : ''}`, ...refs,
      el('p', '이 답변은 해당 주차에 관측한 AI 추천입니다. 실제 방문 이유를 증명하지 않습니다.', { class: 'meta' }));
  }
  function renderAnswer() {
    if (unit === 'week') {
      const c = rows[region], start = C.weekStart(day), end = C.addDays(start, 6);
      const known = events.filter(e => e.code === region && e.start <= end && e.end >= start);
      let lead = broken(day) ? '이 주의 방문자 자료를 불러오지 못했습니다. 새로고침해 주세요. 0명이라는 뜻이 아닙니다.'
        : loading(day) ? '주간 방문자 자료를 불러오는 중입니다.'
        : !c ? '이 주의 방문자 합계는 미확인이라 많았는지 적었는지 알 수 없습니다. 0명이라는 뜻이 아닙니다.'
        : `한 주 추정 방문자 합계는 ${num(c.value)}명입니다. 비교 자료 부족으로 평소 대비 증감과 이유는 미확인입니다.`;
      const items = [];
      if (c && !loading(day)) {
        const otherWeeks = C.weeklySeries(store, C.yearOf(start), region)
          .filter(w => w.cell && w.start !== start).map(w => w.cell.value);
        const middle = c.pct === null ? null : C.median(otherWeeks);
        const diff = middle > 0 ? (c.value - middle) / middle * 100 : null;
        const basis = middle === null ? `다른 완성 주가 ${otherWeeks.length}주로 비교 자료가 부족합니다.`
          : `월요일 기준 ${C.yearOf(start)}년의 다른 완성 ${otherWeeks.length}주 중간값 ${num(middle)}명${diff === null ? '이라 증감률을 계산할 수 없습니다.' : ` 대비 ${signed(diff)}입니다.`}`;
        items.push(part('stat', '계산한 값', `월~일 추정 합계 ${num(c.value)}명. ${basis}`, link('한국관광공사 방문자 데이터 출처', 'https://www.data.go.kr/data/15101972/openapi.do')));
        if (middle === 0) lead = `한 주 추정 방문자 합계는 ${num(c.value)}명입니다. 비교 중간값이 0명이라 증감률과 이유는 미확인입니다.`;
        if (diff !== null) {
          const change = Math.abs(diff) < 10 ? '평소 주간과 비슷했습니다' : `평소 주간보다 ${Math.abs(diff).toFixed(1)}% ${diff > 0 ? '많았습니다' : '적었습니다'}`;
          lead = `추정 ${num(c.value)}명으로 ${change}. ${diff >= 10 && known.length
            ? `‘${known.map(e => e.name).join('’, ‘')}’ 일정이 겹쳐 방문 증가의 이유였을 수 있습니다.`
            : Math.abs(diff) >= 10 ? '증감 이유 미확인입니다.' : ''}`.trim();
        }
        if (diff >= 10 && known.length) items.push(part('guess', '추정', '확인된 일정과 방문 증가가 겹칩니다. 방문 목적 자료가 없어 행사 영향을 확정할 수 없습니다.'));
      }
      items.splice(c && !loading(day) ? 1 : 0, 0, ...known.map(eventPart));
      items.push(recommendationPart(known));
      const ul = el('ul'); ul.append(...items);
      $('answer').replaceChildren(el('h3', '왜 많았나, 왜 적었나'), el('p', lead, { class: 'lead' }), ul,
        el('p', `행사 목록은 ${events.length}건만 검토한 일부입니다. 목록에 없다고 행사가 없었다는 뜻은 아닙니다.`, { class: 'meta' }));
      $('brief').textContent = `${names[region]}: ${lead}`;
      return;
    }
    const waiting = isPlan(day) ? [] : missingYears(day), items = [];
    let title = '왜 많았나, 왜 적었나', lead;
    const x = C.explain(store, day, region, events, years);
    const known = x.after ? [x.after.event] : events.filter(e => e.code === region && e.start <= day && day <= e.end);
    if (waiting.length) {
      lead = waiting.some(y => failed.has(y)) ? '비교할 자료를 불러오지 못해 이유를 설명할 수 없습니다. 새로고침해 주세요.' : '비교할 자료를 불러오는 중입니다.';
    } else {
      const w = `${C.WEEK[C.weekday(day)]}요일`;
      const on = known.map(e => `‘${e.name}’`).join(', ');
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
          lead = `${more} ‘${event.name}’ 종료 ${days}일 뒤입니다. 행사가 끝난 것이 이유인지는 확인되지 않았습니다.`;
          if (ref) items.push(part('stat', '행사 중 같은 요일과 비교', `${C.label(ref.date)} ${num(ref.value)}명, 이날 ${num(x.value)}명으로 ${signed(ref.diff)} 차이입니다.`));
        } else {
          lead = `${more} 정확한 이유는 알 수 없습니다.`;
          items.push(part('guess', '이유', on ? `${on} 기간이었지만 방문은 평소보다 적었습니다. 적었던 이유를 보여 주는 자료는 없습니다.`
            : '검토한 행사 목록에 이 날짜와 맞는 행사가 없습니다. 날씨, 단풍, 연휴는 근거 자료가 없어 추측하지 않습니다.'));
        }
      }
      if (x.reason === 'event') items.push(part('guess', '추정', '행사 기간과 방문 증가가 겹칩니다. 방문 자료에는 방문 목적이 없어 행사 때문이라고 확정할 수 없고, 다른 이유가 함께 있었을 수도 있습니다.'));
    }
    const inference = items.findIndex(i => i.getAttribute('class') === 'guess');
    items.splice(inference < 0 ? items.length : inference, 0, ...known.map(eventPart));
    items.push(recommendationPart(known));
    const out = [el('h3', title), el('p', lead, { class: 'lead' })];
    if (items.length) { const ul = el('ul'); ul.append(...items); out.push(ul); }
    out.push(el('p', `행사 목록은 ${events.length}건만 검토한 일부입니다. 목록에 없다고 행사가 없었다는 뜻은 아닙니다.`, { class: 'meta' }));
    $('answer').replaceChildren(...out);
    $('brief').textContent = `${names[region]}${x.status === 'ok' ? ` · 추정 ${num(x.value)}명` : ''}: ${lead}`;
  }

  // ---------- 왜 이 색? ----------
  function renderWhy() {
    const box = $('why-visit'), c = rows[region], y = C.yearOf(day), out = [];
    if (unit === 'week') {
      if (!c) out.push(el('p', broken(day) ? '자료 파일을 불러오지 못해 회색으로 표시했습니다. 방문자가 0명이라는 뜻이 아닙니다.' : loading(day) ? '주간 자료를 불러오는 중입니다.' : '월~일 중 하루 이상 자료가 없어 이 주의 합계는 미확인입니다. 방문자가 0명이라는 뜻이 아닙니다.'));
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
    if (c && mode === 'volume') out.unshift(el('p', `지금 지도는 방문 규모 보기라, ${unit === 'week' ? '한 주 합계 ' : ''}추정 ${num(c.value)}명이 속한 구간의 파란색입니다. 아래는 기본 온도 색의 이유입니다.`));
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
    const topics = selectedTopics();
    if (!topics.length) { box.replaceChildren(el('p', aiStatus(topics))); return; }
    const unit = [], place = [];
    for (const t of topics) for (const e of t.entities) if (e.code === region) (e.match === 'unit' ? unit : place).push([t, e]);
    const item = ([t, e]) => {
      const li = el('li');
      li.append(el('b', e.name), `: “${t.question}”에 AI ${e.models.length}종이 언급`);
      li.append(el('span', `${e.models.join(', ')} · ${t.week} 주차`, { class: 'meta' }));
      li.append(...aiDetail(e));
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
    const y = weekYear(day), now = C.weekStart(day), other = $('compare-region').value, key = `${now}/${region}/${other}`;
    if (key === weeklyKey) return;
    weeklyKey = key;
    const series = C.weeklySeries(store, y, region);
    const cellText = w => !w.cell ? weekGap(w.start) : `${num(w.cell.value)}명 · ${w.cell.pct === null ? '백분위 미확인' : pctText(w.cell.pct)}`;
    const max = Math.max(0, ...series.filter(w => w.cell).map(w => w.cell.value));
    const width = 324 / Math.max(1, series.length);
    const bars = [];
    series.forEach((w, i) => {
      if (!w.cell) return;
      const h = max ? w.cell.value / max * 90 : 0;
      const r = svg('rect', { x: i * width, y: 95 - h, width: Math.max(1, width - 1), height: h, class: 'bar' });
      r.append(svg('title', {}, `${weekLabel(w.start)}: ${cellText(w)}`));
      bars.push(r);
    });
    const at = series.findIndex(w => w.start === now);
    if (at >= 0) bars.push(svg('rect', { x: at * width, y: 97, width, height: 3, fill: '#b4551d' }));  // 선택한 주
    $('weekly-chart').replaceChildren(...bars);
    $('weekly-chart').setAttribute('aria-label', `${y}년 월요일 기준 주간 방문 합계. 자세한 내용은 아래 텍스트 목록 참조`);
    $('weekly-text').replaceChildren(...series.map(w => el('li', `${weekLabel(w.start)}: ${cellText(w)}`)));

    $('compare-name-a').textContent = other ? names[region] : '';
    $('compare-name-b').textContent = other ? names[other] : '';
    if (!other || !Object.hasOwn(pathOf, other)) {
      $('weekly-comparison').replaceChildren();
      $('period-total').textContent = '';
      if ($('weekly-compare-chart')) $('weekly-compare-chart').replaceChildren();
      return;
    }
    const otherSeries = C.weeklySeries(store, y, other);
    $('weekly-comparison').replaceChildren(...series.map((w, i) => {
      const tr = el('tr');
      tr.append(el('th', weekLabel(w.start), { scope: 'row' }),
        el('td', cellText(w)), el('td', cellText(otherSeries[i])));
      return tr;
    }));
    renderWeeklyPair(y, series, otherSeries, other);
    const both = series.map((w, i) => [w, otherSeries[i]]).filter(([a, b]) => a.cell && b.cell);
    const total = k => num(both.reduce((s, pair) => s + pair[k].cell.value, 0));
    $('period-total').textContent = both.length
      ? `두 지역 모두 완성된 ${both.length}주 합계 (${dateText(both[0][0].start)} ~ ${dateText(both.at(-1)[0].end)} 중 완성된 주만): ${names[region]} ${total(0)}명 · ${names[other]} ${total(1)}명. ${y}년 월요일 기준 ${series.length}주 중 ${series.length - both.length}주는 한쪽 이상 자료가 없어 뺐습니다. 백분위는 각 지역의 완성된 주끼리 비교한 값이며, 같은 사람이 여러 날 잡힐 수 있어 실제 인원수가 아닙니다.`
      : `${y}년에는 두 지역 모두 완성된 주가 ${series.some(w => weekGap(w.start) === '불러오지 못함') ? '없습니다. 자료를 불러오지 못했습니다.' : series.some(w => weekGap(w.start) === '불러오는 중') ? '아직 없습니다. 자료를 불러오는 중입니다.' : '없어 합계를 내지 않았습니다.'}`;
  }
  // 두 지역을 0부터 시작하는 같은 축에 그린다. 자료가 없는 주는 선을 끊는다.
  function renderWeeklyPair(y, a, b, other) {
    let box = $('weekly-compare-chart');
    if (!box) {
      box = svg('svg', { id: 'weekly-compare-chart', viewBox: '0 0 324 130', width: '100%', role: 'img' });
      $('period-total').before(box);
    }
    const max = Math.max(0, ...[...a, ...b].filter(w => w.cell).map(w => w.cell.value));
    const line = (series, attrs) => {
      let d = '', joined = false;
      series.forEach((w, i) => {
        if (!w.cell) { joined = false; return; }
        const at = `${((i + 0.5) * 324 / series.length).toFixed(1)} ${(max ? 124 - w.cell.value / max * 90 : 124).toFixed(1)}`;
        d += joined ? `L${at}` : `M${at}h0`;  // h0: 홀로 떨어진 주도 점으로 보인다
        joined = true;
      });
      return svg('path', { d, fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'round', ...attrs });
    };
    const A = { stroke: '#244638' }, B = { stroke: '#3d7694', 'stroke-dasharray': '4 3' };
    const mark = (row, attrs) => svg('line', { x1: 0, x2: 18, y1: row, y2: row, 'stroke-width': 2, ...attrs });
    box.setAttribute('aria-label', `${y}년 ${names[region]}와 ${names[other]}의 주간 방문 합계, 같은 축. 수치는 아래 표 참조`);
    box.replaceChildren(
      mark(6, A), svg('text', { x: 22, y: 9 }, names[region]), mark(18, B), svg('text', { x: 22, y: 21 }, names[other]),
      svg('text', { x: 324, y: 31, 'text-anchor': 'end' }, max ? `최대 ${num(max)}명` : '자료 없음'),
      svg('line', { x1: 0, x2: 324, y1: 34, y2: 34, stroke: '#d9d6c8' }), svg('line', { x1: 0, x2: 324, y1: 124, y2: 124, stroke: '#56645b' }),
      line(a, A), line(b, B));
  }

  function renderTopic() {
    if (!ai) return;
    const t = ai[$('topic').value];
    $('ai-meta').textContent = `${t.week} 주차 · “${t.question}”`;
    $('ai-source').href = t.source;
    $('ai-list').replaceChildren(...t.entities.map(e => {
      const li = el('li');
      li.append(e.code ? el('button', e.name, { type: 'button', 'data-code': e.code }) : el('b', e.name));
      li.append(el('span', `AI ${e.models.length}종 · ${e.match === 'unit' ? names[e.code] : e.match === 'place' ? `${names[e.code]}의 장소·행사` : '시군구 연결 미확인'}`));
      li.append(el('span', e.models.join(', '), { class: 'meta' }), ...aiDetail(e));
      if (e.tags.length) li.append(el('span', `답변 키워드: ${e.tags.join(', ')}`, { class: 'meta' }));
      li.append(link('장소를 지도에서 검색', 'https://map.naver.com/p/search/' + encodeURIComponent(e.name)));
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
    const y = viewYear(day), i = stepOf(day);
    if (i + 1 >= stepCount(y)) { stop(); return; }
    setDay(stepDay(y, i + 1));
    timer = setTimeout(step, +$('speed').value);
  }
  function play() {
    const y = viewYear(day);
    if (stepOf(day) + 1 >= stepCount(y)) setDay(stepDay(y, 0));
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
  $('slider').addEventListener('input', e => { if (timer) stop(); setDay(stepDay(viewYear(day), +e.target.value)); });
  $('date').addEventListener('input', e => { if (e.target.value) { if (timer) stop(); setDay(e.target.value); } });
  $('years').addEventListener('change', e => {
    const y = +e.target.value;
    // 주간에서 날짜만 옮기면 1월 1일 무렵 주가 전년도로 되돌아가므로 같은 번째 주로 옮긴다.
    setDay(unit === 'week' ? stepDay(y, Math.min(Math.max(0, stepOf(day)), stepCount(y) - 1)) : C.inYear(day, y));
  });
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
  const first = fetchYears(day);
  Promise.all(first.map(loadYear)).then(() => years.filter(y => files[y] && !first.includes(y)).forEach(loadYear));
})();
