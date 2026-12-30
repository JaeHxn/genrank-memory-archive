"""docs/ 빌드 결과의 브라우저 확인. Playwright가 있는 환경에서 실행한다.
사용: python browser_static.py [msedge|chrome|chromium 실행 파일 경로]   (외부 요청은 모두 차단)"""
import functools, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
target = sys.argv[1] if len(sys.argv) > 1 else "msedge"
launch = {"executable_path": target} if "/" in target or "\\" in target else {"channel": target}


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "docs")))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}/"
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, **launch)
        errors, external = [], []
        for name, size in (("pc", (1440, 900)), ("mobile", (390, 844))):
            page = browser.new_page(viewport={"width": size[0], "height": size[1]})
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("response", lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith((base, "data:")) else (external.append(r.request.url), r.abort()))
            colors = lambda: page.eval_on_selector_all("#map path", "ps => ps.map(p => p.dataset.s ?? '-').join('')")
            text = lambda sel: page.locator(sel).inner_text()

            page.goto(base + "?region=toString&mode=constructor", wait_until="networkidle")
            assert page.locator("#name").inner_text() and page.locator("#date").input_value()
            page.goto(base + "?date=2026-05-05&region=47130", wait_until="networkidle")
            page.wait_for_function("document.getElementById('status').textContent.includes('개 시군구 방문자 추정값 확인')")
            assert page.locator("#map path").count() == 250
            assert "경주" in text("#name") and page.locator("#date").input_value() == "2026-05-05"
            before = colors()

            # 슬라이더를 실제로 끌면 놓기 전에 색이 바뀐다
            page.locator("#slider").scroll_into_view_if_needed()
            box = page.locator("#slider").bounding_box()
            y = box["y"] + box["height"] / 2
            page.mouse.move(box["x"] + box["width"] * 0.34, y)
            page.mouse.down()
            page.mouse.move(box["x"] + box["width"] * 0.12, y, steps=5)
            page.wait_for_timeout(100)
            assert colors() != before, "슬라이더를 끄는 동안 색이 바뀌지 않음"
            page.mouse.up()

            # 날짜 직접 입력
            page.locator("#date").fill("2025-10-06")
            page.wait_for_function("document.getElementById('day-label').textContent.startsWith('2025년 10월 6일')")

            # 왜 이 색?
            page.locator("#why").click()
            assert "백분위" in text("#why-visit") and "GenRank 원문 답변" in text("#why-ai")
            page.locator("#region").select_option("11110")
            page.wait_for_function("document.getElementById('why-ai').textContent.includes('미확인')")

            # 왜 많았나/적었나: 추가 클릭 없이 답이 보이고 종류별로 나뉜다
            def answer(day, code, *words):
                page.goto(f"{base}?date={day}&region={code}", wait_until="networkidle")
                page.wait_for_function("document.querySelector('#answer .stat') !== null")
                got = text("#answer")
                for word in words:
                    assert word in got, (name, day, code, word, got)
                return got

            answer("2025-04-06", "48129", "왜 많았나?", "진해군항제", "+124.4%", "11일", "확인된 일정", "추정", "2026-12-27", "AI 5종", "증명하지 않습니다")
            answer("2025-10-06", "48170", "왜 많았나?", "+277.8%", "(언론)", "AI 2종")
            answer("2026-02-02", "51790", "왜 적었나?", "-24.7%", "종료 1일 뒤", "2026년 1월 26일", "확인되지 않았습니다")
            answer("2025-04-27", "46860", "함평나비대축제", "이름이 없습니다")
            unknown = answer("2025-10-06", "47130", "정확한 이유는 알 수 없습니다")
            assert "AI" not in unknown and "확인된 일정" not in unknown

            # 지도에서 누르면 바로 답이 바뀐다. 모바일은 지도 아래 한 줄로도 보인다
            answer("2026-01-31", "47130")
            page.evaluate("scrollTo(0,0)")
            page.locator("#r51790").click()
            page.wait_for_function("document.getElementById('answer').textContent.includes('산천어축제')")
            view = page.locator("#brief" if name == "mobile" else "#answer .lead")
            assert "산천어축제" in view.inner_text()
            box = view.bounding_box()
            assert 0 <= box["y"] and box["y"] + box["height"] <= size[1], (name, "답이 화면 밖", box)
            page.screenshot(path=f"answer-{name}.png")

            # 자료 범위 밖은 0이 아니라 미확인
            page.locator("#date").fill("2026-12-25")
            page.wait_for_function("document.getElementById('value').textContent === '미확인'")
            assert set(colors()) == {"-"}
            assert "자료가 없어" in text("#answer") and "%" not in text("#answer")

            # 2027 계획
            page.locator("#years label", has_text="2027").click()
            page.wait_for_function("document.getElementById('kind').textContent.includes('실측 아님')")
            assert "아직 방문 결과가 없는" in text("#answer") and "%" not in text("#answer")

            # 키보드 선택, 확대, 재생
            page.locator("#date").fill("2026-05-05")
            page.locator("#map path[tabindex='0']").focus()
            page.keyboard.press("ArrowDown")
            page.keyboard.press("Enter")
            page.wait_for_function("!document.getElementById('name').textContent.includes('종로구')")
            full = page.locator("#map").get_attribute("viewBox")
            page.locator("#zoom-in").click()
            assert page.locator("#map").get_attribute("viewBox") != full
            page.locator("#zoom-reset").click()
            assert page.locator("#map").get_attribute("viewBox") == full
            page.locator("#play").click()
            page.wait_for_function("document.getElementById('date').value > '2026-05-06'")
            page.locator("#play").click()
            page.wait_for_function("new URLSearchParams(location.search).get('date') === document.getElementById('date').value")

            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{name}: 가로 넘침"
            page.evaluate("scrollTo(0,0)")
            if name == "pc":
                page.screenshot(path="travel-preview.png")
            page.close()
        assert not errors, errors
        assert not external, external
        print("정적 화면 통과: PC/모바일, 끌기 즉시 변색, 날짜 입력, 색 설명, 많고 적은 이유와 근거, 미확인, 2027, 키보드, 확대, 재생, 외부 요청 0")
        browser.close()
finally:
    server.shutdown()
