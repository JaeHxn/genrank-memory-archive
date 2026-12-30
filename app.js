const $=id=>document.getElementById(id);
const day=$('date'), slider=$('slider'), region=$('region');
let year, data={}, timer=null, ai=null, regions=[], request=0, eventRequest=0, aiRequest=0;
const DAY=86400000;
function fmt(n){return new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}).format(n)}
function index(d){return Math.round((Date.parse(d)-Date.UTC(+d.slice(0,4),0,1))/DAY)}
function fromIndex(i){return new Date(Date.UTC(year,0,1)+i*DAY).toISOString().slice(0,10)}
function updateUrl(){const u=new URL(location.href);u.searchParams.set('date',day.value);if(region.value)u.searchParams.set('region',region.value);else u.searchParams.delete('region');history.replaceState(null,'',u)}
async function get(path){const r=await fetch(path);if(!r.ok)throw Error('unavailable');return r.json()}
async function setYear(){const y=+day.value.slice(0,4);year=y;$("year").value=String(y);slider.max=Math.round((Date.UTC(y+1,0,1)-Date.UTC(y,0,1))/DAY)-1;slider.value=index(day.value);const id=++request;data={};try{const res=await get('/api/year?year='+y);if(id!==request)return;data=res.days||{};}catch{}render()}
function selectRegion(code){region.value=code;render();updateUrl()}
function render(){
  const rows=data[day.value]||{}, selected=region.value, r=regions.find(x=>x.code===selected);
  for(const p of document.querySelectorAll('#map path')){const v=rows[p.dataset.code];p.dataset.pct=v&&v[1]!==null?Math.min(4,Math.floor(v[1]/25)+1):'';p.classList.toggle('selected',p.dataset.code===selected)}
  const present=Object.keys(rows).length, known=Object.keys(data).length;
  $('coverage').textContent=present?('선택일 '+fmt(present)+'개 지역 자료 · 연도 '+known+'일 확보'):('선택일 자료 미확인 · 연도 '+known+'일 확보. 회색은 0명이 아닙니다.');
  $('region-name').textContent=r?.name||'전국';
  const v=rows[selected];$('count').textContent=v?(fmt(v[0])+'명 추정'):'미확인';
  $('comparison').textContent=v?(v[1]===null?'확보 '+v[2]+'일: 상대 혼잡도 산정에는 최소 30일 필요':'같은 지역 내 '+v[1]+'백분위 · 확보 '+v[2]+'일 기준'):'방문자 추정 자료 없음. 미래 예측이나 0명으로 처리하지 않습니다.';
  const choices=Object.entries(data).filter(([d,rs])=>d>=day.value&&d<=new Date(Date.parse(day.value)+7*DAY).toISOString().slice(0,10)&&rs[selected]?.[1]!==null&&rs[selected]?.[1]!==undefined).sort((a,b)=>a[1][selected][1]-b[1][selected][1]);
  $('quieter').textContent=choices.length&&v?.[1]!==null&&choices[0][1][selected][1]<v?.[1]?'과거 같은 주 덜 붐볐던 날짜: '+choices[0][0]+' (실측 추정치 비교, 미래 예측 아님)':'비교 가능한 더 한산한 날짜 미확인';
  $('route').href='https://map.naver.com/p/search/'+encodeURIComponent((r?.name||'대한민국')+' 여행');
  renderAI();updateUrl();
}
function renderAI(){if(!ai)return;const list=$('ai-list');list.replaceChildren();const r=regions.find(x=>x.code===region.value);
  // Exact city-level names only; metro-wide mentions cannot be assigned to districts.
  const alias={'경주시':'경주','전주시':'전주','강릉시':'강릉','여수시':'여수','속초시':'속초','통영시':'통영','제주시':'제주시','춘천시':'춘천','평창군':'평창','홍천군':'홍천','부여군':'부여','무주군':'무주'};
  const matched=$('topic').value==='cities'&&r&&alias[r.short]?ai.entities.find(x=>x.name===alias[r.short]||x.name===r.short):null;
  const top=matched?[matched,...ai.entities.filter(v=>v!==matched).slice(0,4)]:ai.entities.slice(0,5);
  for(const row of top){const li=document.createElement('li');li.textContent=row.name+' · 공개 응답에 언급한 AI '+row.models.length+'종 ('+row.models.join(', ')+')'+(row.reason_tags?.length?' · 응답 문장 키워드: '+row.reason_tags.join(', '):'');list.appendChild(li)}
  $('ai-status').textContent=ai.week+' 주차'+(ai.snapshot?' (저장된 공식 자료)':'')+' · '+ai.question+(r?(matched?' · 선택 지역과 동일한 명칭 확인':' · 선택 지역과 동일 범위의 추천 미확인'):'')+'. 언급 AI 수는 방문자 수도 공식 순위도 아닙니다.';
  const v=data[day.value]?.[region.value];
  if(matched&&v&&v[1]!==null)$('comparison').textContent+=' / AI '+matched.models.length+'종 언급: 추천 관측 주차와 방문 날짜가 다르며, 같은 시점 비교가 아닙니다.'+(matched.models.length>=3&&v[1]<=25?' 선택한 과거 날짜는 이 지역에서 상대적으로 한산했습니다.':'');
  $('ai-source').href=ai.source;
}
async function loadAI(){const id=++aiRequest;ai=null;$('ai-list').replaceChildren();$('ai-status').textContent='GenRank 응답 확인 중.';try{const result=await get('/api/genrank?topic='+$('topic').value);if(id!==aiRequest)return;ai=result;render()}catch{if(id!==aiRequest)return;$('ai-status').textContent='GenRank 서버 키 또는 API 미연동. 원본 링크에서 실제 답변을 읽을 수 있습니다.';const qs={cities:'cities-best-general',attractions:'travel-attractions-best-general',events:'events-best-general',spring:'cultural-best-general-3',winter:'travel-mountains-best-general-2'};$('ai-source').href='https://www.genrank.com/ko-kr/q/'+qs[$('topic').value]}}
async function loadEvents(){const id=++eventRequest;$('events').replaceChildren();$('events-status').textContent='행사 확인 중.';try{const result=await get('/api/festival?date='+day.value);if(id!==eventRequest)return;$('events-status').textContent=result.events.length?'선택일 전국 공식 등록 행사 (최대 첫 페이지, 지역 필터 아님)':'조회된 행사가 없습니다. 미등록 행사는 포함되지 않습니다.';for(const e of result.events.slice(0,15)){const li=document.createElement('li');li.textContent=e.title+' · '+e.address+' '+(e.start||'')+'~'+(e.end||'');$('events').appendChild(li)}}catch{if(id===eventRequest)$('events-status').textContent='한국관광공사 행사 API 미연동 또는 오류.'}}
$("year").onchange=()=>{day.value=$("year").value+"-01-01";day.onchange()};
day.onchange=()=>{if(!day.value)return;if(+day.value.slice(0,4)!==year)setYear();else{slider.value=index(day.value);render()}loadEvents()};
slider.oninput=()=>{day.value=fromIndex(+slider.value);render()};slider.onchange=loadEvents;
$('play').onclick=()=>{if(timer){clearInterval(timer);timer=null;$('play').textContent='▶ 자동재생';loadEvents()}else{$('play').textContent='Ⅱ 일시정지';timer=setInterval(()=>{slider.value=(+slider.value+1)%(+slider.max+1);slider.oninput()},160)}};
region.onchange=()=>selectRegion(region.value);
document.querySelectorAll('#map path').forEach(p=>{p.onclick=()=>selectRegion(p.dataset.code);p.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectRegion(p.dataset.code)}}});
$('topic').onchange=loadAI;$('copy').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);$('copy').textContent='링크 복사 완료'}catch{window.prompt('이 링크를 복사하세요',location.href)}};
(async()=>{regions=await get('/regions.json');await setYear();loadAI();loadEvents()})().catch(()=>{$('coverage').textContent='지도 자료를 불러오지 못했습니다.'});
