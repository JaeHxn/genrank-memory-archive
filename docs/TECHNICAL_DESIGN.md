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
| 공식 행사 일정 | 미연동(403), 추정 금지 |
| GitHub 공개 소스 | 최초 웹 커밋 43f3170 원격 일치 |
| GitHub Pages URL/공개 영상/대회 제출 | 미완료 |

실제 공개 URL, 배포 커밋, 전체 날짜/코드 매칭 수, 정적 테스트 및 스크린샷, 실제 이용자 반응을 기록해 완성도를 개선한다.

[제품 기획](PRODUCT_PLAN.md) · [GenRank 심사 기준](https://www.genrank.com/ko-kr/contest)
