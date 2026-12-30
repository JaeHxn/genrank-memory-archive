import threading
from playwright.sync_api import sync_playwright
import app

server=app.ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="msedge",headless=True)
        page=browser.new_page(viewport={"width":1280,"height":900})
        errors=[];page.on("pageerror",lambda err: errors.append(str(err)))
        page.goto(f"http://127.0.0.1:{server.server_port}/?date=2025-01-01&region=11110",wait_until="networkidle")
        page.wait_for_function("document.getElementById('count').textContent.includes('명 추정')")
        page.wait_for_function("document.querySelectorAll('#ai-list li').length>=3")
        assert page.locator("#map path").count()==250
        assert page.locator("#map path.selected").count()==1
        page.locator("#region").select_option("47130")
        page.wait_for_function("document.getElementById('region-name').textContent.includes('경주')")
        page.locator("#topic").select_option("winter")
        page.wait_for_function("document.getElementById('ai-status').textContent.includes('눈꽃')")
        page.locator("#slider").fill("15")
        assert page.locator("#date").input_value()=="2025-01-16"
        page.locator("#play").click();page.wait_for_timeout(400);page.locator("#play").click()
        assert page.locator("#date").input_value()!="2025-01-16"
        page.locator("#year").select_option("2026")
        page.wait_for_function("document.getElementById('date').value.startsWith('2026')")
        page.screenshot(path="travel-preview.png",full_page=True)
        assert not errors,errors
        print("Browser interaction passed: 250 paths, actual visitor value, topic, slider, playback, year selection")
        browser.close()
finally:
    server.shutdown();thread.join();server.server_close()
