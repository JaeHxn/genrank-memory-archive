# 여행온도 365
**여행 날짜를 고르는 전국 시군구 지도.** GenRank 추천과 한국관광공사 일별 방문자 추정 / 행사 자료를 분리해 읽는다. 기존 추억 대진표는 Git 이력에서 보존했다.

## 기획·설계 문서
- [제품 기획서](docs/PRODUCT_PLAN.md)
- [기술 설계서](docs/TECHNICAL_DESIGN.md)

## 정적 웹 빌드 (GitHub Pages `/docs`)
키와 네트워크 없이 `visitors.sqlite3`, `regions.json`, `events.json`, `genrank-snapshot.json`만 읽어 `docs/`를 만든다. 화면 원본은 `static/`이며 `docs/`의 결과 파일은 직접 고치지 않는다. SQLite는 공개하지 않고 집계 `visitors-YYYY.json.gz`만 내보낸다.

```
python build_static.py --expect-days 560 --expect-rows 130520
python -m unittest -v
node --test test_core.js test_page.js
python browser_static.py msedge
```

`test_page.js`는 빌드된 `docs/`를 최소 DOM으로 실행하므로 빌드 뒤에 돌린다.

`browser_static.py`만 Playwright가 필요하다. 미리보기: `python -m http.server 8080 --directory docs`. 공개 주소가 다르면 빌드에 `--site-url https://…/`를 준다. 2027년은 2025·2026년 같은 시기 ±7일의 같은 요일 평균이며 예보가 아니다.

## 왜 많았나, 왜 적었나 (v2)
지역이나 날짜를 고르면 그날 방문이 평소보다 많았는지 적었는지와 확인된 근거를 바로 보여 준다. 네 가지를 나눠 적는다.

- 계산한 값: 앞뒤 42일 같은 요일의 중간값과 비교한 비율. 선택일과 그 지역의 알려진 행사일은 빼고, 3일 미만이면 계산하지 않는다. 차이가 10% 미만이면 비슷한 날이다.
- 확인된 일정: `events.json`에 출처와 함께 적은 행사 기간. 공공기관 자료와 언론 보도를 구분한다.
- 추정: 많았던 날이 행사 기간이면 "이유였을 수 있다"까지만 말한다. 종료 1~7일 뒤에 적었으면 행사 중 같은 요일과의 차이를 보여 주되 종료를 원인으로 단정하지 않는다. 맞는 행사가 없으면 이유를 모른다고 답한다.
- GenRank AI 추천: 행사 이름이 완전히 같은 항목만 조사 주차, 모델 수, 원문 링크와 함께 붙인다. 방문일보다 나중의 조사이므로 원인의 증거가 아니다.

`events.json`은 5건만 검토한 부분 목록이다. 행사를 더하려면 지역 코드, 이름, 시작·종료일, 설명, https 출처(`official` 또는 `news`), 이름을 찾을 GenRank 주제(`genrankTopics`)를 적고 다시 빌드한다. 형식이 틀리면 빌드가 멈춘다.

## 실행 (기존 Python 개발 웹)
Python 3.10+ (표준 라이브러리만 사용), `python app.py` → http://127.0.0.1:8000/
`python -m unittest -v`; `node --check app.js`(선택).
GenRank 한국어 과거판은 환경 변수 `GENRANK_API_KEY`를 지정한 뒤 `py -3 data_layer.py ai-snapshot YYYY-MM-DD`로 수집한다. 날짜는 일요일 기준이다. 날짜를 생략하면 최신 완료판을 수집한다. 다섯 질문의 주차가 일치해야 갱신하며 기존 관측판을 보존한다. 성공 후 정적 사이트를 다시 빌드한다. 공식 API 인증 오류가 발생하면 기존 파일을 유지한다. [GenRank API v2 문서](https://www.genrank.com/api/v2/docs.md)

서버 환경 변수 `GENRANK_API_KEY`, `KTO_VISITOR_KEY`, `KTO_EVENT_KEY` 설정. 키는 브라우저, URL, Git에 넣지 않는다. .env.example은 템플릿이며 자동 로딩하지 않는다.

실제 KTO 서비스 키 활용 승인 후: `python data_layer.py fetch 2026-01-01 2026-12-29` (날짜별 페이지네이션·서비스 쿼터 고려; 먼저 1일만 검증하고 점진 확대). 외지인(b)만 가져오고 API 결과의 5자리 지역 코드·날짜를 확인한다. 불일치 지역은 매칭하지 않는다. 공식 내려받기 자료가 있을 때만 date,region_code,visitors 컬럼으로 정규화한 CSV를 `python data_layer.py csv file.csv`로 가져올 수 있다. 데이터베이스와 CSV는 Git 무시. 배포용 방문자 연도별 압축 스냅샷을 포함하면 키 없이 과거 자료를 조회한다. 데이터가 확보되지 않은 날짜/코드는 미확인; 임의 수치 없음. 날짜별 조회는 저장된 SQLite 읽기라 365일 재생 자체는 API 사용량을 소비하지 않는다.

## 방법과 한계
- 2023 경계 250개 시군구 도형. V-World 원본 2023-07-29, KnellBalm 가공 (출처 표시 자유 사용 조건): https://github.com/KnellBalm/kr-admin-geojson . map_build.py로 좌표 투영 및 소수점 단순화. 행정구역 개편이나 코드체계 차이는 미확인으로 표시.
- 방문자: 한국관광공사 이동통신 기반 추정 외지인(b) 값, 소수 포함. 실시간 인파·관광객 개인 수 아님. 날짜/지역 임의 합산 금지. 연도 내 지역별 최소 30일 값에서 중간순위 백분위; 데이터 없는 날짜는 미확인, 미래 예측 없음. 같은 기간의 확보된 과거 날짜끼리만 비교.
- GenRank API: GET /api/v2/questions/{slug}/results?language=ko (cities-best-general, travel-attractions-best-general, events-best-general, cultural-best-general-3, travel-mountains-best-general-2). 실제 응답의 entity role answer와 model_id 고유 개수만 표시. 공식 점수·순위라고 주장하지 않음. 출처 페이지와 주차, 실제 모델 이름 표시. 정확히 같은 행정단위라고 확인된 일부 시/군만 이름 매핑; 광역(서울·부산 등)을 한 구에 자동 할당하지 않음. 24시간 프로세스 캐시, 실패는 명확히 표시. 최신 완료 주차는 API 기본 동작; 장기 호스팅 시 저장소 기반 캐시 추가 권장.
- 공식 행사는 선택 날짜에 겹치는 첫 페이지 100건 중 최대 15건 표시(전국, 지역 필터 없음). 공식 등록/변경 내역을 확인한다. 행사와 방문 증가의 인과를 주장하지 않는다.
- 개인 날짜/지역 URL 복사와 네이버 지도 검색; GPS·개인정보 수집 안 함.
- SEO: 서버가 날짜/지역별 제목·설명·지도 경계와 핵심 안내를 HTML로 반환; OG 이미지와 robots 포함. 초기 HTML에도 선택 지역 방문 추정치와 저장된 GenRank 요약을 포함한다. 배포 후 OG 이미지 절대 URL 확인 필요.
- 공모전 제출: 공개 배포 주소, GitHub 커밋 URL, 공개 시연 영상, 작품 이름/설명 필요. 아직 배포/접수하지 않음.

[출처: GenRank.com](https://www.genrank.com/ko-kr/q/cities-best-general) · [공식 API](https://www.genrank.com/api/v2/docs.md) · [공모전](https://www.genrank.com/ko-kr/contest)
[한국관광공사 방문자 API 신청](https://www.data.go.kr/data/15101972/openapi.do) · [행사 정보 API 신청](https://www.data.go.kr/data/15101578/openapi.do)

## 실제 연동 상태
GenRank 실제 5개 질문을 공식 API로 확인했고 2026-12-27 주차의 집계 응답을 저장했다. 관광공사 방문자 API도 실호출 확인(2025-01-01 매칭 235지역). 2026-11-30은 데이터 응답 확인, 12월 다수 표본은 빈 결과. 2018-01-01 응답 확인, 2017-12-31은 빈 결과. 날짜/지역별 데이터 미확인을 0으로 취급하지 않는다. 행사 API는 별도 이용승인이 없어 현재 미연동(HTTP 403). 테스트 fixture는 테스트 중에만 사용. 일주일 최대 1000행씩 페이지를 나눠 호출하고 실행당 425회 한도를 적용한다. 브라우저 시간 슬라이더는 저장 데이터만 읽는다.

스냅샷 갱신: python data_layer.py snapshot 2025 / 2026, python data_layer.py ai-snapshot (GenRank 환경변수 필요). 공식 데이터의 출처·측정 주차 및 날짜를 유지한다. 실제 API 원문/인증키는 저장하지 않는다.

## 1차 정적 웹 검증 (2026-12-30)

- Claude Code Opus 5.6 Low 구현, Codex 검토 및 보완. 실제 560일/130,520행 스냅샷 (2025-01-01~12-09, 2026-01-01~08-05), GenRank 5개 질문 2026-12-27 관측 주차. 개인 식별 데이터·원본 SQLite·키 미포함.
- Python 10개, Node 6개 통과. 클라우드의 로컬 Chromium 실행 파일이 없고 Playwright 공식 다운로드가 403을 반환해 자동 브라우저 테스트는 이 환경에서 미완료; 배포 후 브라우저 수동 검증 별도.
- 미래 참고값은 과거 동일 시기/요일 자료 평균이며 실제 관측/예보가 아니다. 미수집일은 0이 아닌 회색.
- 배포는 GitHub Pages main /docs, URL 및 실제 공개 상태는 배포 후 확인. 공모전 제출은 별도.

## v2 검증 (2026-12-30)

- 560일/130,520행으로 빌드. Python 12개, Node 17개 통과. 배포 자료로 계산한 값: 진해 2025-04-06 +124.4%, 진주 2025-10-06 +277.8%, 화천 2026-01-31 +222.0%, 화천 2026-02-02 -24.7%.
- `test_page.js`는 빌드된 화면 코드를 최소 DOM으로 실행한 결과다. 이 환경에는 실행할 수 있는 브라우저가 없어 `browser_static.py`(배치, 모바일, 터치)는 돌리지 못했다. 배포 전에 PC에서 실행해야 한다.
- 행사 출처 주소는 의뢰받은 목록을 옮긴 것이며 이 작업 중에 다시 열어 보지 않았다.
