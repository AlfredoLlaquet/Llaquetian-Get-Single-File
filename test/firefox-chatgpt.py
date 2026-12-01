"""Run with: python3 test/firefox-chatgpt.py <built Firefox extension.zip> [layout ...]

Requires OpenSSL, Selenium 4.54+, Firefox and geckodriver 0.37.1+. FIREFOX_BINARY
and GECKODRIVER can select their executables. All fixture traffic is loopback-only.
With no layouts selected, the harness runs every case. To exercise large conversations
only, append window-500 reverse-500. Both mix short messages with 60-paragraph replies.
The reverse timeline reveals its oldest 450 messages in nine asynchronous batches.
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

from selenium import webdriver
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait


FIXTURE = Path(__file__).with_name("fixtures") / "chatgpt-scroll.html"
CHAT = "/c/00000000-0000-0000-0000-000000000001"
LARGE_CASES = {"window-500", "reverse-500"}


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith(CHAT):
            mime, data = "text/html; charset=utf-8", FIXTURE.read_bytes()
        elif self.path == "/fixture.svg":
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


def start_server(directory):
    key, cert = directory / "key.pem", directory / "cert.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=chatgpt.com", "-addext", "subjectAltName=DNS:chatgpt.com",
                    "-keyout", key, "-out", cert], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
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


def verify_archive(driver, filename, origin, count):
    driver.get(filename.as_uri())
    bodies = driver.execute_script("""
        return [...document.querySelectorAll("article")].map(article => [
            article.querySelector("h2")?.textContent,
            [...article.querySelectorAll("p,code,th,td,a")].map(element => element.textContent)
        ]);
    """)
    assert len(bodies) == count, f"Expected {count} messages, found {len(bodies)}"
    for n, (heading, elements) in enumerate(bodies, start=1):
        assert heading == ("You" if n % 2 else "ChatGPT"), f"Incorrect speaker for message {n}: {heading}"
        expected = ["Repeat this question." if n in (5, 19, 205, 405) else f"Message {n}"]
        if count == 500 and n % 76 == 42:
            expected.extend(f"Message {n}, paragraph {p} of 60. Keep this line in order." for p in range(1, 61))
        if n == 8:
            expected.extend(["let n = 7;\nreturn n;", "Rating", "five", "Fixture link"])
        assert elements == expected, f"Message {n} body differs: {elements!r}"
    assert driver.execute_script("return document.querySelector('article a')?.href") == origin + "/reference"
    assert driver.execute_script("""
        return [["Fixture image", 8], ["Generated fixture", 12]].every(([alt, width]) => {
            const img = document.querySelector('article img[alt="' + alt + '"]');
            return img && img.currentSrc.startsWith("data:image/") && img.complete && img.naturalWidth === width;
        });
    """), "The archived HTTPS and revoked blob images must open from embedded bytes"
    text = driver.execute_script("return document.body.innerText")
    assert "Sidebar-only text" not in text and "Unsent draft" not in text


def capture_error(driver):
    return driver.execute_script("""
        return document.querySelector("singlefile-error-bar")?.shadowRoot?.querySelector(".text span")?.textContent;
    """)


def run_case(driver, extension_id, origin, downloads, mode):
    driver.get(origin + CHAT + "?layout=" + mode)
    wait = WebDriverWait(driver, 600 if mode in LARGE_CASES else 90)
    before = set(downloads.glob("*.html"))
    position = driver.execute_script("return viewport.scrollTop")
    summary = ""
    started = time.monotonic()
    click_toolbar(driver, extension_id)
    if mode in ("cancel", "navigate"):
        wait.until(lambda d: d.execute_script("return viewport.scrollTop") != position)
        if mode == "cancel":
            click_toolbar(driver, extension_id)
        else:
            driver.execute_script("history.pushState({}, '', '/c/different-conversation')")
    if mode in ("gap", "stream", "navigate"):
        message = wait.until(capture_error)
        expected = {"gap": "numbered", "stream": "still responding", "navigate": "changed"}
        assert expected[mode] in message, message
        assert set(downloads.glob("*.html")) == before, "A failed capture created a partial file"
    elif mode == "cancel":
        wait.until(lambda d: d.execute_script("return viewport.scrollTop") == position)
        assert set(downloads.glob("*.html")) == before, "A canceled capture created a file"
    else:
        def result(d):
            error = capture_error(d)
            if error:
                raise AssertionError(f"{mode}: {error}")
            return next(iter(set(downloads.glob("*.html")) - before), None)

        filename = wait.until(result)
        assert driver.execute_script("return viewport.scrollTop") == position, "Reading position was not restored"
        peak = driver.execute_script("return Number(document.documentElement.dataset.maxMounted)")
        assert 0 < peak <= 8, f"Fixture mounted {peak} messages at once"
        if mode in ("reverse", "reverse-500"):
            assert driver.execute_script("return document.documentElement.dataset.oldest") == "0", "Older history did not finish loading"
            batches = driver.execute_script("return Number(document.documentElement.dataset.batches)")
            assert batches == (9 if mode == "reverse-500" else 2), f"Unexpected count of history batches: {batches}"
        if mode in LARGE_CASES:
            assert driver.execute_script("return Number(document.documentElement.dataset.tallest) > 3 * viewport.clientHeight")
        count = 500 if mode in LARGE_CASES else 120 if mode == "long" else 24
        verify_archive(driver, filename, origin, count)
        summary = f" ({count} archived in order, at most {peak} mounted)"
    print(f"PASS {mode}{summary} in {time.monotonic() - started:.1f}s", flush=True)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    package = Path(sys.argv[1]).resolve(strict=True)
    modes = sys.argv[2:] or ["window", "shells", "hydrate", "reverse", "transcript", "long", "window-500", "reverse-500",
                            "gap", "stream", "cancel", "navigate"]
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
