"""docs/ 빌드 결과의 브라우저 확인. Playwright가 있는 환경에서 실행한다.
사용: python browser_static.py [msedge|chrome|chromium 실행 파일 경로] [빌드 폴더] [pc|mobile]   (외부 요청은 모두 차단)
빌드 폴더를 주면 docs/ 대신 그 폴더를 검사하고 캡처도 그 안에 저장한다. 화면을 하나만 고르면 PC와 모바일을 동시에 돌릴 수 있다."""
import functools, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
target = sys.argv[1] if len(sys.argv) > 1 else "msedge"
launch = {"executable_path": target} if "/" in target or "\\" in target else {"channel": target}
site = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else ROOT / "docs"
shots = site if len(sys.argv) > 2 else Path()
SIZES = {"pc": (1440, 900), "mobile": (390, 844)}
if len(sys.argv) > 3:
    SIZES = {sys.argv[3]: SIZES[sys.argv[3]]}


def wait(page, condition):
    """wait_for_function은 반복 확인 때 페이지 안에서 eval을 써서 CSP에 막힌다. CSP를 켠 채 검사하려고 밖에서 묻는다."""
    for _ in range(300):
        if page.evaluate(condition):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"시간 초과: {condition}")


def check_layout(page, name):
    """첫 화면 배치: 요약 위치, 검색칸 폭, 누르는 크기, 범례 위치와 기준."""
    box = lambda sel: page.locator(sel).bounding_box()
    bottom = lambda b: b["y"] + b["height"]
    bar, brief, map_, legend, detail = (box(s) for s in ("div.bar", "#brief", "#map", "#legend", "#detail"))
    if name == "mobile":
        assert page.locator("#brief").inner_text()
        assert bottom(bar) <= brief["y"] and bottom(brief) <= map_["y"], ("요약이 조작부와 지도 사이가 아님", bar, brief, map_)
        search = box("#region-search")
        assert search["x"] >= bar["x"] and search["x"] + search["width"] <= bar["x"] + bar["width"] + 1, ("검색칸 넘침", search)
        assert map_["y"] + map_["height"] / 2 < SIZES[name][1], ("첫 화면에 지도가 절반도 안 보임", map_)
    else:
        assert brief is None, "PC는 오른쪽 답과 겹치는 요약을 숨긴다"
        assert detail["x"] >= map_["x"] + map_["width"], ("상세가 지도 오른쪽이 아님", detail, map_)
    small = page.evaluate("""() => [...document.querySelectorAll('button, select, input:not([type=radio]), .seg label, .about, summary')]
        .filter(e => e.getClientRects().length).map(e => [e.id || e.textContent.trim(), e.getBoundingClientRect()])
        .filter(([, r]) => r.width < 43.5 || r.height < 43.5).map(([n, r]) => `${n} ${r.width}x${r.height}`)""")
    assert not small, (name, "44px보다 작은 조작부", small)
    assert 0 <= legend["y"] - bottom(map_) <= 60, ("범례가 지도에서 멂", legend, map_)
    basis = page.locator("#legend-basis")
    assert "상대값" in basis.inner_text() and "절대값" not in basis.inner_text()
    page.locator("#modes label", has_text="방문 규모").click()
    wait(page, "document.querySelector('#legend .a0')")
    assert "절대값" in basis.inner_text() and "상대값" not in basis.inner_text()
    page.locator("#modes label", has_text="인기").click()
    wait(page, "document.querySelector('#legend .c0')")
    fill = page.locator("#weekly-chart rect").first.evaluate("e => getComputedStyle(e).fill")
    assert fill != "rgb(0, 0, 0)", "주간 막대에 색이 지정되지 않음"
    assert not page.locator(".table-scroll").is_visible(), "비교 지역을 고르기 전 빈 표가 보임"
    page.locator("#compare-region").select_option("11110")
    wait(page, "document.querySelector('#weekly-comparison tr')")
    assert page.locator(".table-scroll").is_visible() and box(".table-scroll")["height"] <= 330
    page.locator("#compare-region").select_option("")
    page.evaluate("scrollTo(0,0)")


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(site)))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, **launch)
        errors, external = [], []
        for name, size in SIZES.items():
            page = browser.new_page(viewport={"width": size[0], "height": size[1]})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("response", lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith((base, "data:")) else (external.append(r.request.url), r.abort()))
            colors = lambda: page.eval_on_selector_all("#map path", "ps => ps.map(p => p.dataset.s ?? '-').join('')")
            text = lambda sel: page.locator(sel).inner_text()

            page.goto(base + "?region=toString&mode=constructor")
            assert page.locator("#name").inner_text() and page.locator("#date").input_value()
            page.goto(base + "?date=2026-05-05&region=47130")
            wait(page, "document.getElementById('status').textContent.includes('개 시군구 방문자 추정값 확인')")
            assert page.locator("#map path").count() == 250
            assert "경주" in text("#name") and page.locator("#date").input_value() == "2026-05-05"
            page.screenshot(path=shots / f"first-{name}.png")
            check_layout(page, name)
            before = colors()
            lead = text("#answer .lead")

            # 슬라이더를 실제로 끌면 놓기 전에 색이 바뀐다
            page.locator("#slider").scroll_into_view_if_needed()
            box = page.locator("#slider").bounding_box()
            y = box["y"] + box["height"] / 2
            page.mouse.move(box["x"] + box["width"] * 0.34, y)
            page.mouse.down()
            page.mouse.move(box["x"] + box["width"] * 0.12, y, steps=5)
            page.wait_for_timeout(100)
            assert colors() != before, "슬라이더를 끄는 동안 색이 바뀌지 않음"
            assert text("#answer .lead") != lead, "슬라이더를 끄는 동안 방문 설명이 바뀌지 않음"
            page.mouse.up()

            # 날짜 직접 입력
            page.locator("#date").fill("2025-10-06")
            wait(page, "document.getElementById('day-label').textContent.startsWith('2025년 10월 6일')")

            # 왜 이 색?
            page.locator("#why").click()
            wait(page, "document.getElementById('why-ai').textContent.includes('관측 자료 미확인')")
            assert not page.locator("#why-ai a").count()
            assert "백분위" in text("#why-visit")
            page.locator("#region").select_option("11110")
            wait(page, "document.getElementById('why-ai').textContent.includes('미확인')")

            # 왜 많았나/적었나: 추가 클릭 없이 답이 보이고 종류별로 나뉜다
            def answer(day, code, *words):
                page.goto(f"{base}?date={day}&region={code}")
                wait(page, "document.querySelector('#answer .stat') !== null && document.querySelector('#answer .later')?.textContent.includes('관측 자료 미확인')")
                got = text("#answer")
                for word in words:
                    assert word in got, (name, day, code, word, got)
                assert not page.locator("#answer .later a").count()
                return got

            answer("2025-04-06", "48129", "왜 많았나?", "진해군항제", "+124.4%", "11일", "확인된 일정", "추정")
            answer("2025-10-06", "48170", "왜 많았나?", "+277.8%", "(언론)")
            answer("2026-02-02", "51790", "왜 적었나?", "-24.7%", "종료 1일 뒤", "2026년 1월 26일", "확인되지 않았습니다")
            answer("2025-04-27", "46860", "함평나비대축제")
            unknown = answer("2025-10-06", "47130", "정확한 이유는 알 수 없습니다")
            assert "확인된 일정" not in unknown

            page.locator("#units label", has_text="주간").click()
            wait(page, "document.getElementById('value').textContent.startsWith('한 주 합계')")
            assert "관측 자료 미확인" in text("#answer .later")
            weekly_total = text("#value")
            page.locator("#slider").press("ArrowRight")
            wait(page, "document.getElementById('date').value === '2025-10-13'")
            assert text("#value").startswith("한 주 합계") and text("#value") != weekly_total
            page.locator("#units label", has_text="일별").click()
            wait(page, "document.getElementById('slider').getAttribute('aria-label') === '1년 중 날짜'")
            assert not text("#value").startswith("한 주 합계")
            assert "관측 자료 미확인" in text("#answer .later")

            # 방문자 추정치가 없는 날에도 그 날짜의 관측 주차가 있으면 추천을 확인할 수 있다
            page.goto(base + "?date=2026-12-27&region=47130")
            wait(page, "document.querySelector('#answer .later')?.textContent.includes('실제 방문 이유를 증명하지 않습니다')")
            assert "2026-12-27" in text("#answer .later")
            assert page.locator("#answer .later a").count()

            # 지도에서 누르면 바로 답이 바뀐다. 모바일은 지도 위 요약으로 보인다
            answer("2026-01-31", "47130")
            page.evaluate("scrollTo(0,0)")
            page.locator("#r51790").click()
            wait(page, "document.getElementById('answer').textContent.includes('산천어축제')")
            view = page.locator("#brief" if name == "mobile" else "#answer .lead")
            assert "산천어축제" in view.inner_text()
            box = view.bounding_box()
            assert 0 <= box["y"] and box["y"] + box["height"] <= size[1], (name, "답이 화면 밖", box)
            page.screenshot(path=shots / f"answer-{name}.png")

            # 자료 범위 밖은 0이 아니라 미확인
            page.locator("#date").fill("2026-12-25")
            wait(page, "document.getElementById('value').textContent === '미확인'")
            assert set(colors()) == {"-"}
            assert "자료가 없어" in text("#answer") and "%" not in text("#answer")

            # 2027 계획
            page.locator("#years label", has_text="2027").click()
            wait(page, "document.getElementById('kind').textContent.includes('실측 아님')")
            assert "아직 방문 결과가 없는" in text("#answer") and "%" not in text("#answer")

            # 키보드 선택, 확대, 재생
            page.locator("#date").fill("2026-05-05")
            page.locator("#map path[tabindex='0']").focus()
            page.keyboard.press("ArrowDown")
            page.keyboard.press("Enter")
            wait(page, "!document.getElementById('name').textContent.includes('종로구')")
            full = page.locator("#map").get_attribute("viewBox")
            page.locator("#zoom-in").click()
            assert page.locator("#map").get_attribute("viewBox") != full
            page.locator("#zoom-reset").click()
            assert page.locator("#map").get_attribute("viewBox") == full
            page.locator("#play").click()
            wait(page, "document.getElementById('date').value > '2026-05-06'")
            page.locator("#play").click()
            wait(page, "new URLSearchParams(location.search).get('date') === document.getElementById('date').value")

            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{name}: 가로 넘침"
            page.evaluate("scrollTo(0,0)")
            if name == "pc":
                page.screenshot(path=shots / "travel-preview.png")
            page.close()
        assert not errors, errors
        assert not external, external
        print(f"정적 화면 통과({'/'.join(SIZES)}): 배치, 끌기 즉시 변색, 날짜 입력, 색 설명, 많고 적은 이유와 근거, 미확인, 2027, 키보드, 확대, 재생, 외부 요청 0")
        browser.close()
finally:
    server.shutdown()
