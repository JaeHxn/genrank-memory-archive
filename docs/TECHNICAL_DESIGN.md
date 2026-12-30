# 여행온도 365 — 기술 설계서

## 1. 구조

- 서버형 개발: Python 표준 라이브러리 ThreadingHTTPServer, SQLite(로컬 원천 수치), JSON/HTML/JS/CSS.
- 배포형: GitHub Pages 무료 정적 호스팅. 빌드 스크립트가 공개 가능한 집계 스냅샷(압축 JSON)과 SVG 경계, SSR 초기 HTML을 docs에 생성. Pages는 API 키·DB·서버 Python을 사용하지 않는다. 스냅샷은 승인된 PC의 API 호출로 갱신한 뒤 검증 및 Git commit/push. GitHub Pages 실제 활성화 여부는 배포 시 확인.
- 브라우저는 지도/연도 파일을 최초 1회 읽고 UTC 날짜 방식으로 날짜 계산·슬라이더·자동재생. YYYY-MM-DD 지역코드 결합을 사용. 공개 Pages의 상대 URL 구조에서 동작하도록 설계.
- 저장소 이름: `JaeHxn/genrank-memory-archive`. 기존 추억 대진표 Git 이력 보존. 현재 앱과 별개 프로젝트인 추억 타임머신이나 말이음은 수정하지 않음.

## 2. 공식 API와 검증 근거

### 한국관광공사 DataLabService

- 공식 신청: https://www.data.go.kr/data/15101972/openapi.do
- GET https://apis.data.go.kr/B551011/DataLabService/locgoRegnVisitrDDList
- 주요 요청: serviceKey(서버만), MobileOS=ETC, MobileApp, startYmd/endYmd(YYYYMMDD), pageNo, numOfRows=1000, _type=json. 날짜 범위 전국 조회; 지역 코드 필터 요청하지 않음.
- 응답: response.header.resultCode, response.body.totalCount/items.item, 각 행의 signguCode, signguNm, baseYmd, touDivNm, touNum. 외지인(b)만 선택. 같은 날짜·코드에 상충 중복이 생기면 적재 중단. 범위 밖 날짜/음수/NaN 금지. 날짜/지역 합산 금지.
- 단위: 일별 추정 외지인 방문자. 통신자료 기반이며 전체 고유 인구·실측 관광객·실시간 혼잡도가 아니다.
- 관측 검증: 2018-01-01 522 원천행, 2019/2020 772 원천행, 2017-12-31 및 2015/16/17 표본 0행. 적어도 2018-01-01 응답 확인(전체 제공 기간의 연속성 미검증). 2026-11-30 807 원천행; 12월 1/8/14/15/16/23/28/29/30 표본 0행. 최신 실제 응답으로 확인한 날짜 11/30, 실시간 아님. 0행은 미확인이지 방문자 0명이 아니다.
- 2025-01-01 정확히 일치한 235개 지역을 직접 확인. 2025/26 수집 중이며 최종 수치는 완료 후 문서 갱신.

### GenRank

공식 문서 https://www.genrank.com/api/v2/docs.md
- GET /api/v2/questions/cities-best-general/results?language=ko
- GET /api/v2/questions/travel-attractions-best-general/results?language=ko
- GET /api/v2/questions/events-best-general/results?language=ko
- GET /api/v2/questions/cultural-best-general-3/results?language=ko
- GET /api/v2/questions/travel-mountains-best-general-2/results?language=ko
- 응답 question.text/slug, week_start, models.model_id/name, responses.status/model_id/response_text/entities.role/name/rank/citations.domain. status=ok, role=answer만 읽고 이름별 고유 모델 수·모델명·응답 위치를 저장한다. 위치는 AI 응답 내 순서이지 공식 통합 순위가 아니다. 같은 문장에 나타나는 제한된 키워드로 추천 이유를 표시하고 원문 출처 연결. 응답 전문/키는 저장하지 않는다.
- 원문: https://www.genrank.com/ko-kr/q/cities-best-general , https://www.genrank.com/ko-kr/q/travel-attractions-best-general , https://www.genrank.com/ko-kr/q/events-best-general , https://www.genrank.com/ko-kr/q/cultural-best-general-3 , https://www.genrank.com/ko-kr/q/travel-mountains-best-general-2
- 2026-12-27 실제 주간 데이터 5개 질문 스냅샷 확인. 기본 endpoint는 최신 완료 주 조회. 차후 저장 갱신 시 /runs?language=ko completed 확인 및 주간 비교; 필요한 시점에만 요청. 프로세스 캐시 24h, 정기 갱신 과잉 호출 금지.

### 관광정보 행사 API (현재 미연동)

공식 신청 https://www.data.go.kr/data/15101578/openapi.do. GET /B551011/KorService2/searchFestival2?eventStartDate=...&eventEndDate=... . 국문 관광정보 이용승인 필요; 기존 DataLab 키로 1회 검증 HTTP 403. 사용자 과거 데이터로 충분하다고 결정하여 별도 활용신청 또는 결제하지 않음. 화면에 미연동 표시.

## 3. 데이터 모델, 공간 결합

SQLite visitors(day TEXT ISO, code TEXT, value REAL, PRIMARY KEY(day,code)). 원천 공개 데이터 중 사용 값만 저장. 공개용 `visitors-2025.json.gz`, `visitors-2026.json.gz` 예정: days:{date:{code:[추정수치, 해당 연도 내 백분위, 확보일수]}}, covered:검증 매칭 행 개수. SQLite 원본/CSV는 공개 Git 대상 아님.

경계 원본: V-World 2023-07-29, KnellBalm 가공 https://github.com/KnellBalm/kr-admin-geojson, 출처표시 자유 사용 조건. SVG 좌표 단순화 map_build.py. 250개 시군구 도형 및 정확히 일치한 5자리 SIG_CD. 2024/2026 행정코드 변동, 광역·기초 구분 및 전국 데이터 범위 차이 때문에 불일치 지역 회색. 구 데이터가 포함된 시 전체의 AI 명칭을 구별로 단순 할당하지 않는다. 검증된 시/군 이름 소수만 정확한 대응을 적용하고 나머지는 미확인. 향후 최신 공식 경계·검증된 코드 매핑 표 도입으로 보완.

## 4. 계산과 해석

- 연도별 해당 지역 확보 수치 오름차순 정렬. 30일 이상인 경우만 동률 중간순위 백분위: 100×(lower_bound(value)+upper_bound(value))/(2N). 최소 0·최대 100에 가까운 상대 수준. 전국 절대 수치 순위가 아니다. 누락을 0으로 채우지 않음.
- 색상: 0–<25 연녹색, 25–<50 녹색, 50–<75 황색, 75–100 적갈색. 값/표본 부족은 회색과 '미확인'. 기간/지역 단위 값을 임의 합산 금지.
- 2027 미래 선택: 2025/26 각각의 같은 달·일 중심 ±7일, 같은 요일에 관측된 자료로만 지역별 역사 참고값. 두 개 이상 표본이 있어야 결과. 방문 추정값 평균 및 각 과거 연도 백분위 평균, 표본 날짜와 표본일을 표시. 실제 미래 실측/인과/정확한 예측 아님. 날짜 선택/추천 행동에만 참고.
- 2025/26 실제 선택: 해당 날짜 수치, 확보 연도 내 상대 강도, 가까운 7일 중 덜 붐볐던 실제 날짜. 2026은 2025 동월일 별도 비교(요일 차이 가능).
- 인기/여유: 선택일 해당 지역의 상대 강도 높은/낮은 후보. 숨은: 동일 행정단위의 AI 언급 확인 + 역사 백분위 ≤25. 최고 인기 원인/수요를 보장하지 않음.
- 전국 AI 관측과 날짜별 시군구 추정 값은 시간·측정 방식이 다름. 같은 값으로 합성 점수를 만들지 않으며, 화면에 날짜/주차·근거를 나란히 붙인다.

### 왜 많았나, 왜 적었나 (v2)

- 기준값: 선택일 앞뒤 42일의 같은 요일(최대 12일)에서 그 지역의 알려진 행사일을 뺀 중간값. 확보일이 3일 미만이거나 중간값이 0이면 계산하지 않는다. 기간이 해를 넘으면 두 연도 파일을 모두 받은 뒤 계산하고, 받지 못하면 비율을 표시하지 않는다. 비율 = 선택일 값 / 중간값 - 1. 절댓값 10% 미만은 비슷한 날(화면 구분을 위한 임의 기준).
- 판정(`core.js` `explain`): 많고 행사 중이면 `event`(가능성만), 적고 행사 종료 1~7일 뒤면 `after`(행사 중 가장 늦은 같은 요일과 비교, 원인 단정 없음), 그 밖에는 `unknown`. 행사 중인데 적었던 날도 `unknown`이다. 2027년과 자료 없는 날은 판정하지 않는다.
- `events.json`: `reviewed`, `coverage: "partial"`, `events[{code, name, start, end, about, sources[{type, label, url, note?}], genrankTopics}]`. 빌드가 지역 코드, 날짜, 순서, 중복, 출처, 주제를 검사하고, 지정한 주제에서 이름이 완전히 같은 GenRank 항목만 `genrank`로 붙인다. 항목의 지역이 확인돼 있는데 행사 지역과 다르면 빌드를 멈춘다. 결과는 초기 HTML의 boot JSON과 `docs/events.json`에 들어간다.
- 초기 HTML에는 기본 날짜·지역의 첫 답을 `build_static.py`가 같은 방식으로 계산해 넣는다.
- 한계: 5건만 검토했다. 명절, 날씨, 단풍 자료는 없어 원인으로 말하지 않으며 비교에서 따로 보정하지도 않는다. 예를 들어 진주 2025-10-06은 추석과 겹치지만 화면에는 행사 기간과 "다른 이유가 함께 있었을 수도 있다"는 말만 나온다.

## 5. 키·쿼터·운영

- Windows 사용자의 승인된 DPAPI 암호화 파일로 GenRank와 KTO 별도 저장. 해독은 로컬 프로세스 환경변수로만 수행. 평문 키/DPAPI blob/개인 PC 절대경로/요청 URL 로그/DB를 Git/Pages/브라우저에 노출하지 않음. 키는 공개 문서·영상에 넣지 않는다.
- KTO 1,000건/일 사용자 제한; 일별 여유 100건 확보를 위해 소프트 900건/일. 각 7일 범위, 페이지 1,000건; 초기 2025 및 2026 총 600여건 예상 + 소수 날짜 검증. 코드 실행당 425회 상한; 중복 실행하지 않고 누계 확인. API 오류 재시도 폭주 금지. UI 날짜 조회는 캐시/정적 파일, API 호출 0회.
- GenRank 공모전 계정 30분당이 아닌 **분당 30**, 하루 1,000, 월 10,000권한(일요일 기본 한도). 데이터 갱신은 필요한 때만. 실제 인기상 분석에 유료 모델/광고를 자동 사용하지 않음.
- Git 공개용 source, 압축 집계, 데이터 출처, 문서, 테스트만 명시적으로 stage하고 secret scan. 사용자의 승인 없이 외부 제출/결제하지 않는다.

## 6. 웹/배포/SEO

경로 기본 /?date=2026-01-01&region=47130. 날짜·지역 공유해 같은 화면으로 복원. GitHub Pages 프로젝트 경로에서는 상대 자산 URL 사용. 초기 HTML의 제목·description·선택일·지역·실제 수치 또는 미확인과 AI 저장 주차를 표시; OG 이미지·robots 허용. 정적 배포는 query별 서버 렌더링 불가하므로 기본 페이지에 실제 데이터/설명 삽입하고 지역별 /region/{code}/, 주제별 /theme/{slug}/ 정적 HTML 확장은 다음 스프린트. 배포 후 인덱스 실제 접근, 모바일 UI, 크롤러 초기 HTML 검증. 지도 링크는 네이버 지도 검색(공유/외부 링크이며 자동 예약 아님).

## 7. 검증 및 완료 조건

| 항목 | 상태 |
|---|---|
| 250 경계 SVG 인터랙션 | 실제 Edge 통과 |
| 실제 KTO 수치·누락 처리 | 실제 KTO 1일 235지역, 수집 계속 |
| GenRank 5 질문·주차·응답 | 실제 API 검증, 저장된 요약 |
| 연도·슬라이더·재생·지역 선택 | 실제 Edge 통과 |
| Python 단위/HTTP 4 테스트 | 통과 (합성 fixture는 테스트만) |
| JS 문법 | 통과 |
| 2027 과거 근거 표시·모드 | 코드 보완 완료 후 실제 UX 검증 예정 |
| 공개 방문자 스냅샷 | 수집 종료 후 커밋 예정 |
| 공식 행사 일정 API | 미연동(403), 추정 금지 |
| 검토한 행사 근거(`events.json`) | 5건, 일부 목록. 계산·연결·문구 자동 테스트 통과, 실제 브라우저 확인 전 |
| GitHub 공개 소스 | 최초 웹 커밋 43f3170 원격 일치 |
| GitHub Pages URL/공개 영상/대회 제출 | 미완료 |

실제 공개 URL, 배포 커밋, 전체 날짜/코드 매칭 수, 정적 테스트 및 스크린샷, 실제 이용자 반응을 기록해 완성도를 개선한다.

[제품 기획](PRODUCT_PLAN.md) · [GenRank 심사 기준](https://www.genrank.com/ko-kr/contest)

## 8. Claude/Codex 인수인계 (2026-12-30 사용자 지시로 작업 중지)

- 사용자가 코딩은 Claude로 이어서 진행하기로 결정했다. Dot은 2026-12-30에 추가 코딩·배포·API 수집을 중단했다. 현재 공개 GitHub에는 기존 실제 웹 코드(43f3170)와 기획/기술 문서만 있다. 로컬 작업트리의 app.js/index.html/style.css에서 2027 계획 모드 및 인기/여유/숨은 여행 UX를 작업하던 수정이 **미커밋**으로 남아 있으며, 의도적으로 보존했다. 해당 수정은 정적 Pages 및 최종 브라우저 테스트가 아직 완료되지 않았다.
- 같은 PC의 동일 프로젝트 폴더에서 시작한다. `git status --short`, `git log -3 --oneline`, `git diff -- app.js index.html style.css`로 작업 중 변경을 확인한다. 로컬 변경을 지우거나 강제 덮어쓰지 않는다. 원격 최신화가 필요한 경우 먼저 차이를 검토하고 안전한 상태에서 `git pull --ff-only`를 사용한다. 동시에 두 에이전트가 같은 파일을 바꾸지 않는다. 변경 후 `python -m unittest -v`, `node --check app.js`, 선택적으로 실데이터가 확보된 상태에서 `python browser_smoke.py`(Playwright + Edge 필요)를 실행한다. `git diff --check`, secret scan, 명시적 파일 stage, `git commit`, `git push origin main`, 원격 HEAD 확인 순서로 진행한다. GitHub Pages 배포와 공모전 제출 상태는 별도 검증한다.
- 수집 중지 당시 **실제 로컬 SQLite 기록**: 2025-01-01~2025-12-09, 343일 / 80,605 매칭행; 2026-01-01~2026-08-05, 217일 / 49,915 매칭행. 총 560일 / 130,520행(목표 699일 대비 80.1%). 2026년 7월 이후 주별 1,435행(205 지역×7일) 등 행정구역 코드 변화로 누락이 커졌다. 기존 2023 경계와 정확히 일치하는 코드만 적재하므로 회색/미확인 유지. 실제 데이터베이스는 로컬에 남아 있으며 아직 공개 스냅샷 생성/push하지 않았다.
- 오늘 수집을 중단했다. 2025 49개 완료 주(6페이지/주 표본으로 ~294회 추정), 2026 31개 완료 주(실제 로그 186회), 커버리지 검증 약 22회 및 중간 취소 요청이 있을 수 있어 약 500회 규모로 추정, 정확한 총 호출수는 서비스 로그로 확인 필요. 1,000/일 및 900 소프트 한도 보호를 위해 같은 날 무조건 재시작하지 말 것. 다음날 잔여 쿼터 확인 후 Windows 사용자 승인된 암호화 보관본을 프로세스 환경변수로만 읽고 아래 미수집 구간부터 재개한다. 추가 이용승인/키 발급/배포 비용/외부 공모전 제출은 원칙대로 사용자 판단.

```powershell
# 이미 승인된 키를 현재 Windows 사용자의 로컬 DPAPI에서만 읽는다.
# 값을 echo하거나 포함된 요청 URL을 출력하지 않는다.
$secure = ConvertTo-SecureString ([IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'GenRank\\kto-key.dpapi')))
$env:KTO_VISITOR_KEY = [System.Net.NetworkCredential]::new('', $secure).Password
try {
  python data_layer.py fetch 2025-12-10 2025-12-31
  # 첫 구간 성공과 쿼터를 확인한 후 다음 구간
  python data_layer.py fetch 2026-08-06 2026-11-30
} finally { Remove-Item Env:KTO_VISITOR_KEY -ErrorAction SilentlyContinue }
# 실제 DB coverage 확인 후에만 공개 집계 파일 생성
python data_layer.py snapshot 2025
python data_layer.py snapshot 2026
```

- GitHub Pages 구현: `docs/PRODUCT_PLAN.md`, `docs/TECHNICAL_DESIGN.md` 보존. 정적 빌드에서 `docs/index.html`(초기 지도·실데이터와 공개 메타), JS/CSS/regions.json/OG/GenRank 저장 요약/연도별 공개 압축 집계 및 `.nojekyll`만 생성. URL 상대 경로로 설정; `date`·`region` 쿼리 복원, gzip 브라우저 읽기 지원, API 키·서버·DB 없이 동작. repo settings → Pages → main /docs 배포, 실제 주소·404·자산·모바일·브라우저 콘솔 및 출처 검증. 코드/스냅샷 검증 이후에 활성화한다. 정적 웹에는 새 실데이터 자동 호출이 없으므로 최신화는 승인된 PC에서 실행 후 커밋한다. Pages 실제 활성화/공개 URL/대회 제출은 아직 없다.

- 2027 추천 모드의 브라우저 테스트는 계획 상태: 동일 요일 과거 표본 ≥2, 표본 날짜/평균/출처, 2027 실측 아닌 라벨, 미실측 0 금지, 실제 2025/26 모드와 분리, 사용자 날짜 후보 버튼·지도 이동 검증. 이전 버전 4개 테스트 및 Edge 기본 사용자 동작 통과 사실과 혼동하지 않는다.
