"""Open real Firefox captures offline and verify the icon and all eight messages."""

import base64
import runpy
import sys
import tempfile
from pathlib import Path

from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait

debug = runpy.run_path(str(Path(__file__).with_name("firefox-chatgpt-debug.py")))
common = debug["common"]
MESSAGES = ["Reference to example instructions"] + [f"Message {n}" for n in range(2, 9)]
ICON = '<link rel="icon" href="tab.png" sizes="48x48" type="image/png">'
SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="13"/></svg>'


def conversation(icons):
    rows = []
    for n, label in enumerate(MESSAGES, start=1):
        role = "user" if n % 2 else "assistant"
        content = f'<button data-prompt-link-label="{label}">{label}</button>' if n == 1 else label
        rows.append(f'<section data-testid="conversation-turn-{n}" data-turn="{role}"><p>{content}</p></section>')
    return ('<!doctype html><meta charset="utf-8"><base href="/site/"><title>Eight messages</title>' +
            icons + '<p id="menu-target">Test debug mode</p><main>' + ''.join(rows) + '</main>')


def main():
    package = Path(sys.argv[1]).resolve(strict=True)
    png = Path(__file__).with_name("fixtures").joinpath("chatgpt-upload.png").read_bytes()
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        fixture = root / "conversation.html"
        downloads = root / "saves"
        downloads.mkdir()
        resources = {"/site/tab.png": ("image/png", png), "/site/vector.svg": ("image/svg+xml", SVG),
                     "/site/invalid.png": ("image/png", b"not an image")}
        with common["start_server"](root, fixture, resources) as server, common["start_browser"](downloads) as driver:
            extension_id = driver.install_web_extension(str(package), permanent=False).id
            origin = f"https://chatgpt.com:{server.server_port}"
            previous_settings = {}
            icon_disabled = {"saveFavicon": False}
            images_blocked = {"blockImages": True}
            size_limit = {"maxResourceSizeEnabled": True, "maxResourceSize": 0.00005}
            cases = [
                ("declared icons", '<link rel="icon" href="vector.svg" type="image/svg+xml">' + ICON, {}, SVG),
                ("another declared icon works", '<link rel="icon" href="missing.svg"><link rel="icon" href="invalid.png">' + ICON, {}, png),
                ("no tab icon declared", '<link rel="apple-touch-icon" href="tab.png">', {}, None),
                ("unavailable icon", '<link rel="icon" href="/favicon.ico">' + ICON.replace('sizes=', 'media="not all" sizes='), {}, None),
                ("icon saving disabled", ICON, icon_disabled, None),
                ("images blocked", ICON, images_blocked, None),
                ("icon exceeds the selected size limit", ICON, size_limit, None),
                ("ordinary conversation save", ICON, {}, png),
            ]
            defaults = {"saveFavicon": True, "blockImages": False, "maxResourceSizeEnabled": False, "maxResourceSize": 10}
            for number, (name, declarations, settings, expected) in enumerate(cases, start=1):
                if settings != previous_settings:
                    debug["change_test_profile"](driver, extension_id, {**defaults, **settings})
                    previous_settings = settings
                fixture.write_text(conversation(declarations))
                driver.get(origin + common["CHAT"] + f"?case={number}")
                files = set(downloads.glob("*.html"))
                if name == "ordinary conversation save":
                    common["click_toolbar"](driver, extension_id)
                else:
                    debug["start"](driver)
                    if number == 1:
                        debug["permission_prompt"](driver, True)

                def completed(browser):
                    if browser.find_elements(By.CSS_SELECTOR, "singlefile-conversation-debug"):
                        reason = debug["panel"](browser).find_element(By.CSS_SELECTOR, "strong + div").text
                        raise AssertionError(f"{name} unexpectedly paused. {reason}")
                    return set(downloads.glob("*.html")) - files

                wait = WebDriverWait(driver, 90)
                wait.until(completed)
                saved = common["wait_for_file"](driver, downloads, files, wait, name)
                with driver.context("chrome"):
                    driver.execute_script("Services.io.offline = true")
                try:
                    driver.get(saved.as_uri())
                    result = driver.execute_script("""
                        return {messages: [...document.querySelectorAll("article")].map(a => a.innerText.trim()),
                                warnings: !!document.querySelector("footer[data-capture-warnings]"),
                                icons: [...document.querySelectorAll("head link[rel~=icon]")].map(link => link.href)};
                    """)
                    assert result["messages"] == MESSAGES and not result["warnings"], (name, result["messages"])
                    if expected:
                        assert len(result["icons"]) == 1, (name, result["icons"])
                        header, data = result["icons"][0].split(",", 1)
                        assert header.startswith("data:image/") and base64.b64decode(data, validate=True) == expected, name
                    else:
                        assert not result["icons"], (name, result["icons"])
                finally:
                    with driver.context("chrome"):
                        driver.execute_script("Services.io.offline = false")
                print("PASS", name, "with all eight messages offline", flush=True)

            # Use a second origin so Firefox cannot reuse the first server's cached 404.
            with common["start_server"](root, fixture, {"/favicon.ico": ("image/png", png)}) as ordinary:
                files = set(downloads.glob("*.html"))
                driver.get(f"https://chatgpt.com:{ordinary.server_port}/ordinary-page")
                common["click_toolbar"](driver, extension_id)
                saved = common["wait_for_file"](driver, downloads, files, WebDriverWait(driver, 60), "ordinary website")
                driver.get(saved.as_uri())
                icon = driver.execute_script("return document.querySelector('link[rel~=icon]')?.href")
                assert icon and base64.b64decode(icon.split(",", 1)[1], validate=True) == png
                print("PASS ordinary website still saves its default tab icon")


if __name__ == "__main__":
    main()
