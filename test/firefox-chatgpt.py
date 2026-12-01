"""Run with: python3 test/firefox-chatgpt.py <built Firefox extension.zip> [layout ...]

Requires OpenSSL, Selenium 4.54+, Firefox and geckodriver 0.37.1+. FIREFOX_BINARY
and GECKODRIVER can select their executables. All fixture traffic is loopback-only.
With no layouts selected, the harness runs every case. To exercise large conversations
only, append window-500 reverse-500. Both mix short messages with 60-paragraph replies.
The reverse timeline reveals its oldest 450 messages in nine asynchronous batches.
Use accessories disclosure mixed for busy controls, disclosure-only answers and a
conversation with multiple missing or empty turns. All chat text is synthetic.
"""

import os
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait


FIXTURE = Path(__file__).with_name("fixtures") / "chatgpt-scroll.html"
CHAT = "/c/00000000-0000-0000-0000-000000000001"
LARGE_CASES = {"window-500", "reverse-500"}
CASE_LENGTHS = {"long": 120, "mixed": 72, "window-500": 500, "reverse-500": 500}
CHANGED_CHATS = {"navigate", "navigate-late", "branch"}
STANDARD_SAVES = {"ordinary", "selection", "frame"}
WARNED_CASES = CHANGED_CHATS | {"gap", "empty", "busy", "incomplete", "anonymous", "stream", "stream-late", "mixed"}


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == CHAT:
            mime, data = "text/html; charset=utf-8", self.server.fixture.read_bytes()
        elif path in self.server.resources:
            mime, data = self.server.resources[path]
        elif path == "/ordinary-page":
            mime = "text/html; charset=utf-8"
            data = (b'<!doctype html><title>Ordinary fixture</title><p>First ordinary paragraph</p>'
                    b'<p>Second ordinary paragraph</p><img src="/fixture.svg" alt="Ordinary image">'
                    b'<iframe title="Fixture frame" src="/nested-frame"></iframe>')
        elif path == "/nested-frame":
            mime, data = "text/html; charset=utf-8", b'<!doctype html><title>Frame fixture</title><p>Nested frame text</p>'
        elif path == "/fixture.svg":
            mime = "image/svg+xml"
            data = b'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


def start_server(directory, fixture=FIXTURE, resources=None):
    key, cert = directory / "key.pem", directory / "cert.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=chatgpt.com", "-addext", "subjectAltName=DNS:chatgpt.com",
                    "-keyout", key, "-out", cert], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
    server.fixture = fixture
    server.resources = resources or {}
    server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def start_browser(downloads):
    options = webdriver.FirefoxOptions()
    binary = os.environ.get("FIREFOX_BINARY") or shutil.which("firefox") or shutil.which("firefox-esr")
    if binary:
        options.binary_location = binary
    options.add_argument("-headless")
    options.accept_insecure_certs = True
    for key, value in {
        "intl.locale.requested": "en-US",
        "network.dns.localDomains": "chatgpt.com",
        "network.proxy.type": 0,
        "network.trr.mode": 5,
        "browser.download.folderList": 2,
        "browser.download.dir": str(downloads),
        "browser.download.useDownloadDir": True,
        "browser.download.alwaysOpenPanel": False,
    }.items():
        options.set_preference(key, value)
    service = Service(executable_path=os.environ.get("GECKODRIVER") or shutil.which("geckodriver"),
                      service_args=["--allow-system-access"])
    return webdriver.Firefox(service=service, options=options)


def click_toolbar(driver, extension_id):
    # Pin and click the actual add-on toolbar button in this disposable Firefox profile.
    with driver.context("chrome"):
        driver.execute_script("""
            const win = Services.wm.getMostRecentWindow("navigator:browser");
            const widgetId = arguments[0].toLowerCase().replace(/[^a-z0-9_-]/g, "_") + "-browser-action";
            win.CustomizableUI.addWidgetToArea(widgetId, win.CustomizableUI.AREA_NAVBAR);
            const node = win.CustomizableUI.getWidget(widgetId).forWindow(win).node;
            node.querySelector(".unified-extensions-item-action-button").click();
        """, extension_id)


def verify_archive(driver, filename, origin, count, mode, summary_warnings):
    driver.get(filename.as_uri())
    bodies = driver.execute_script("""
        return [...document.querySelectorAll("article[data-message-author-role]")].map(article => [
            article.getAttribute("data-message-author-role"), article.getAttribute("data-testid"),
            [...article.querySelectorAll("p,code,th,td,a")].map(element => element.textContent)
        ]);
    """)
    if mode in CHANGED_CHATS:
        # A session change can preserve the starting window plus a disconnected prefix.
        # Ordinals here are part of the rendered source, independent of article position.
        numbers = [int(test_id.removeprefix("conversation-turn-")) for _, test_id, _ in bodies]
        assert 0 < len(numbers) < count, f"Expected some original messages, found {numbers}"
        assert sorted(set(numbers)) == numbers and all(1 <= n <= count for n in numbers), numbers
        if mode != "navigate":
            assert numbers[0] == 1, f"The collected beginning was lost: {numbers}"
    else:
        missing = {12, 20, 28, 36, 44, 47, 52, 60, 68} if mode == "mixed" else set()
        if mode in ("empty", "gap", "tool"):
            missing.add(10)
        numbers = [n for n in range(1, count + 1) if n not in missing]
    assert len(bodies) == len(numbers), f"Expected {len(numbers)} messages, found {len(bodies)}"
    for n, (role, _, elements) in zip(numbers, bodies):
        if mode == "anonymous" and n == 10:
            assert role not in ("assistant", "user"), f"Invented speaker for anonymous message: {role}"
        else:
            assert role == ("user" if n % 2 else "assistant"), f"Incorrect speaker for message {n}: {role}"
        expected = ["Repeat this question." if n in (5, 19, 205, 405) else f"Message {n}"]
        if mode == "disclosure" and n == 10:
            expected = []
            assert driver.execute_script("""
                const turn = document.querySelector("article[data-testid='conversation-turn-10']");
                return turn.innerText.trim() == "Show fixture details" && !turn.querySelector("button,[role=button],svg");
            """), "The disclosure's visible label must survive once as static transcript text"
        if (mode == "accessories" and n == 10) or (mode == "mixed" and n in (10, 26, 42, 58)):
            expected.append("Second authored block")
        if count == 500 and n % 76 == 42:
            expected.extend(f"Message {n}, paragraph {p} of 60. Keep this line in order." for p in range(1, 61))
        if n == 8:
            expected.extend(["let n = 7;\nreturn n;", "Rating", "five", "Fixture link"])
        assert elements == expected, f"Message {n} body differs: {elements!r}"
    link = driver.execute_script("return document.querySelector('article a')?.href")
    assert link == (origin + "/reference" if 8 in numbers else None), f"Unexpected archived link: {link}"
    images = []
    if 8 in numbers:
        images.append(["Fixture image", 8])
    if 16 in numbers:
        images.append(["Generated fixture", 12])
    assert driver.execute_script("""
        return arguments[0].every(([alt, width]) => {
            const img = document.querySelector('article img[alt="' + alt + '"]');
            return img && img.currentSrc.startsWith("data:image/") && img.complete && img.naturalWidth === width;
        });
    """, images), "The archived HTTPS and revoked blob images must open from embedded bytes"
    html = driver.execute_script("return document.documentElement.outerHTML")
    for private in ("Sidebar-only text", "Unsent draft", "Foreign conversation sentinel", "Tool control only",
                    "Temporary answer before hydration"):
        assert private not in html, f"Unexpected content in archive: {private}"
    warnings = driver.execute_script("""
        const footer = document.querySelector("footer[data-capture-warnings]");
        const last = [...document.querySelectorAll("article[data-message-author-role]")].at(-1);
        return footer && (last.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING) ? footer.textContent.toLowerCase() : "";
    """)
    if mode in WARNED_CASES:
        assert warnings, f"{mode}: no warning summary after the transcript"
        archived_warnings = driver.execute_script("""
            return [...document.querySelectorAll("footer[data-capture-warnings] li")].map(item => item.textContent);
        """)
        assert sorted(archived_warnings) == sorted(summary_warnings), f"{mode}: warning summaries differ"
        if mode in ("gap", "mixed"):
            assert "numbered" in warnings, warnings
        if mode in CHANGED_CHATS:
            assert "changed" in warnings, warnings
        if mode.startswith("stream"):
            assert "respond" in warnings or "generat" in warnings or "stream" in warnings, warnings
    else:
        assert not warnings, f"{mode}: unexpected archive warning: {warnings}"
    return numbers


def capture_error(driver):
    return driver.execute_script("""
        return document.querySelector("singlefile-error-bar")?.shadowRoot?.querySelector(".text span")?.textContent;
    """)


def wait_for_file(driver, downloads, before, wait, mode):
    def result(d):
        error = capture_error(d)
        if error:
            raise AssertionError(f"{mode}: {error}")
        return next((file for file in set(downloads.glob("*.html")) - before
                     if file.stat().st_size and not file.with_suffix(".html.part").exists()), None)

    return wait.until(result, f"{mode}: no finished HTML download")


def interrupt_capture(driver, mode):
    driver.execute_script("""
        const mode = arguments[0];
        let reachedStart = false;
        const viewport = document.getElementById("viewport");
        viewport.addEventListener("scroll", function interrupt() {
            if (viewport.scrollTop <= 1) reachedStart = true;
            if (!reachedStart || (mode != "navigate" && viewport.scrollTop < 800)) return;
            viewport.removeEventListener("scroll", interrupt);
            if (mode == "stream-late") {
                const button = document.createElement("button");
                button.dataset.testid = "stop-button";
                button.textContent = "Stop generating";
                document.querySelector("main").append(button);
            } else if (mode == "branch") {
                const rows = document.getElementById("rows");
                function replaceBranch() {
                    for (const turn of rows.querySelectorAll("[data-turn-id]")) {
                        turn.dataset.turnId = "other-branch-" + turn.dataset.testid;
                        turn.innerHTML = "<p>Foreign conversation sentinel</p>";
                    }
                }
                new MutationObserver(replaceBranch).observe(rows, {childList: true});
                replaceBranch();
            } else {
                history.pushState({}, "", "/c/different-conversation");
                const next = document.createElement("main");
                next.innerHTML = '<section data-testid="conversation-turn-1" data-turn="user">' +
                    '<div data-message-author-role="user" data-message-id="foreign"><p>Foreign conversation sentinel</p></div></section>';
                document.querySelector("main").replaceWith(next);
            }
            document.documentElement.dataset.fixtureInterrupted = "true";
        });
    """, mode)


def click_context_command(driver, title, element):
    ActionChains(driver).context_click(element).perform()
    with driver.context("chrome"):
        WebDriverWait(driver, 10).until(lambda d: d.execute_script("""
            const menu = Services.wm.getMostRecentWindow("navigator:browser").document.getElementById("contentAreaContextMenu");
            const item = [...menu.querySelectorAll("menuitem")].find(node => node.getAttribute("label") == arguments[0]);
            if (!item || menu.state != "open") return false;
            const popup = item.parentElement;
            if (popup != menu && popup.state != "open") {
                popup.parentElement.openMenu(true);
                return false;
            }
            popup.activateItem(item);
            return true;
        """, title))


def run_standard_save(driver, extension_id, origin, downloads, mode):
    before = set(downloads.glob("*.html"))
    if mode == "ordinary":
        driver.get(origin + "/ordinary-page")
        click_toolbar(driver, extension_id)
    else:
        driver.get(origin + CHAT + "?layout=" + mode)
        if mode == "selection":
            element = driver.find_element(By.ID, "selection-target")
            driver.execute_script("""
                const range = document.createRange();
                range.selectNodeContents(arguments[0]);
                getSelection().removeAllRanges();
                getSelection().addRange(range);
            """, element)
            click_context_command(driver, "Save selection", element.find_element(By.TAG_NAME, "strong"))
        else:
            driver.switch_to.frame(driver.find_element(By.TAG_NAME, "iframe"))
            click_context_command(driver, "Save frame", driver.find_element(By.TAG_NAME, "p"))
            driver.switch_to.default_content()
    filename = wait_for_file(driver, downloads, before, WebDriverWait(driver, 60), mode)
    driver.get(filename.as_uri())
    text = driver.execute_script("return document.body.innerText.trim()")
    if mode == "ordinary":
        assert "First ordinary paragraph" in text and "Second ordinary paragraph" in text, text
        assert driver.execute_script("return document.querySelector('img')?.src.startsWith('data:image/')")
        driver.switch_to.frame(driver.find_element(By.TAG_NAME, "iframe"))
        assert driver.execute_script("return document.body.innerText.trim()") == "Nested frame text"
        driver.switch_to.default_content()
    elif mode == "selection":
        assert text == "Selected rich phrase only", text
        assert driver.find_element(By.TAG_NAME, "strong").text == "rich phrase"
    else:
        assert text == "Nested frame text", text
    print(f"PASS {mode}", flush=True)


def run_case(driver, extension_id, origin, downloads, mode):
    if mode in STANDARD_SAVES:
        run_standard_save(driver, extension_id, origin, downloads, mode)
        return
    driver.get(origin + CHAT + "?layout=" + mode)
    wait = WebDriverWait(driver, 600 if mode in LARGE_CASES else 180 if mode == "mixed" else 90)
    before = set(downloads.glob("*.html"))
    position = driver.execute_script("return viewport.scrollTop")
    summary = ""
    started = time.monotonic()
    summary_warnings = []
    if mode in CHANGED_CHATS or mode == "stream-late":
        interrupt_capture(driver, mode)
    click_toolbar(driver, extension_id)
    if mode.startswith("stream"):
        live_warning = wait.until(lambda d: d.execute_script("""
            return document.querySelector("singlefile-conversation-progress")?.shadowRoot?.querySelector("details:not([hidden]) li")?.textContent;
        """), f"{mode}: no warning while capture was still running")
        assert "respond" in live_warning.lower(), live_warning
    if mode == "no-messages":
        error = wait.until(capture_error)
        assert "message" in error.lower(), error
        assert set(downloads.glob("*.html")) == before, "An empty conversation created an archive"
    elif mode == "cancel":
        wait.until(lambda d: d.execute_script("return viewport.scrollTop") != position)
        click_toolbar(driver, extension_id)
        wait.until(lambda d: d.execute_script("return viewport.scrollTop") == position)
        wait.until(lambda d: d.execute_script("return !document.querySelector('singlefile-conversation-progress')"))
        assert set(downloads.glob("*.html")) == before, "A canceled capture created a file"
    else:
        filename = wait_for_file(driver, downloads, before, wait, mode)
        if mode in CHANGED_CHATS or mode == "stream-late":
            assert driver.execute_script("return document.documentElement.dataset.fixtureInterrupted") == "true"
        if mode in CHANGED_CHATS:
            if mode != "branch":
                assert driver.current_url.endswith("/c/different-conversation")
            assert "Foreign conversation sentinel" in driver.execute_script("return document.body.innerText")
        else:
            assert driver.execute_script("return viewport.scrollTop") == position, "Reading position was not restored"
        if mode in WARNED_CASES:
            summary_warnings = wait.until(lambda d: d.execute_script("""
                const panel = document.querySelector("singlefile-conversation-summary")?.shadowRoot;
                return panel && [...panel.querySelectorAll("details li")].map(item => item.textContent);
            """), f"{mode}: no final warning summary on the live page")
        peak = driver.execute_script("return Number(document.documentElement.dataset.maxMounted)")
        assert 0 < peak <= 8, f"Fixture mounted {peak} messages at once"
        if mode in ("reverse", "reverse-500"):
            assert driver.execute_script("return document.documentElement.dataset.oldest") == "0", "Older history did not finish loading"
            batches = driver.execute_script("return Number(document.documentElement.dataset.batches)")
            assert batches == (9 if mode == "reverse-500" else 2), f"Unexpected count of history batches: {batches}"
        if mode in LARGE_CASES:
            assert driver.execute_script("return Number(document.documentElement.dataset.tallest) > 3 * viewport.clientHeight")
        count = CASE_LENGTHS.get(mode, 24)
        numbers = verify_archive(driver, filename, origin, count, mode, summary_warnings)
        summary = f" ({len(numbers)} archived in order, at most {peak} mounted)"
    print(f"PASS {mode}{summary} in {time.monotonic() - started:.1f}s", flush=True)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    package = Path(sys.argv[1]).resolve(strict=True)
    modes = sys.argv[2:] or ["window", "shells", "hydrate", "reverse", "transcript", "long", "window-500", "reverse-500",
                            "gap", "empty", "busy", "incomplete", "completing", "anonymous", "tool", "accessories", "stream", "stream-late",
                            "disclosure", "mixed", "no-messages", "cancel", "navigate", "navigate-late", "branch", "ordinary", "selection", "frame"]
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        downloads = root / "downloads"
        downloads.mkdir()
        with start_server(root) as server, start_browser(downloads) as driver:
            extension_id = driver.install_web_extension(str(package), permanent=False).id
            print(f"Firefox {driver.capabilities['browserVersion']}, {package.name}", flush=True)
            for mode in modes:
                run_case(driver, extension_id, f"https://chatgpt.com:{server.server_port}", downloads, mode)


if __name__ == "__main__":
    main()
