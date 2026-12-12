"""The page inside the Android app: window.GGNative stands in for NativeBridge.kt (android/)."""
from __future__ import annotations

import base64

from playwright.sync_api import expect

# A stand-in for the app: records every call, keeps the bytes handed over, and answers like Android does.
FAKE_APP = """
window.__calls = [];
window.__files = {};
window.__incoming = {};
window.GGNative = {
  ready() { __calls.push(['ready']); },
  setTheme(t) { __calls.push(['setTheme', t]); },
  appVersion() { return '2.0.0'; },
  begin(name, mime) { const id = 'f' + Object.keys(__files).length; __files[id] = {name, mime, chunks: []}; return id; },
  append(id, b64) { __files[id].chunks.push(b64); return true; },
  save(id) { __calls.push(['save', id]); setTimeout(() => ggNativeDone(id, true, 'Saved to Downloads/Gridglass'), 50); },
  share(id) { __calls.push(['share', id]); setTimeout(() => ggNativeDone(id, true, ''), 50); },
  read(token) { const q = __incoming[token]; return q && q.length ? q.shift() : ''; },
  close(token) { __calls.push(['close', token]); },
  requestReview() { __calls.push(['review']); },
};
"""


def native_phone(phone):
    phone.ctx.add_init_script(FAKE_APP)
    return phone


def handed_over(page, id_):
    return b"".join(base64.b64decode(c) for c in page.evaluate(f"__files['{id_}'].chunks"))


def wait_for_call(page, name, timeout=5000):
    for _ in range(timeout // 50):
        if calls(page, name):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"the app was never asked to {name}")


def calls(page, name):
    return [c for c in page.evaluate("__calls") if c[0] == name]


def test_app_is_told_when_ready_and_which_theme(phone):
    page = native_phone(phone).open("/")
    expect(page.locator(".tool-card").first).to_be_visible()
    wait_for_call(page, "ready")
    assert len(calls(page, "ready")) == 1
    theme = page.evaluate("document.documentElement.dataset.theme")
    assert ["setTheme", theme] in calls(page, "setTheme")
    page.click('[data-action="theme"]')
    other = "dark" if theme == "light" else "light"
    assert ["setTheme", other] in calls(page, "setTheme")
    # no service worker inside the app
    page.wait_for_timeout(300)
    assert page.evaluate("navigator.serviceWorker ? navigator.serviceWorker.getRegistrations().then(r => r.length) : 0") == 0


def test_download_goes_to_the_phone(phone):
    page = native_phone(phone).open("/#/tool/remove_duplicates")
    page.click('[data-action="sample"]')
    page.wait_for_selector("#pv table")
    page.click("#apply")
    expect(page.locator(".done h1")).to_be_visible()
    page.select_option("#fmt", "csv")
    page.click('[data-action="download"]')
    expect(page.locator("#toast")).to_contain_text("Saved to Downloads/Gridglass")
    [[_, id_]] = calls(page, "save")
    meta = page.evaluate(f"({{name: __files['{id_}'].name, mime: __files['{id_}'].mime}})")
    assert meta["name"].endswith(".csv") and "csv" in meta["mime"]
    data = handed_over(page, id_).decode("utf-8-sig")
    assert data.splitlines()[0].startswith("Order ID") and len(data.splitlines()) == 41  # 40 orders, header


def test_share_button_uses_the_share_sheet(phone):
    page = native_phone(phone).open("/#/tool/remove_duplicates")
    page.click('[data-action="sample"]')
    page.wait_for_selector("#pv table")
    page.click("#apply")
    expect(page.locator('[data-action="share"]')).to_be_visible()  # WebView has no navigator.share
    page.select_option("#fmt", "xlsx")
    page.click('[data-action="share"]')
    wait_for_call(page, "share")
    [[_, id_]] = calls(page, "share")
    assert handed_over(page, id_)[:2] == b"PK"  # an Excel file


def test_file_shared_to_the_app_opens(phone):
    page = native_phone(phone).open("/")
    expect(page.locator(".tool-card").first).to_be_visible()
    csv = "name,city\n" + "".join(f"Person {i},Delhi\n" for i in range(2000))
    raw = csv.encode()
    chunks = [base64.b64encode(raw[i:i + 5000]).decode() for i in range(0, len(raw), 5000)]
    page.evaluate("([t, c]) => { __incoming[t] = c; }", ["tok1", chunks])
    page.evaluate("ggReceiveFile('tok1', 'people.csv', 'text/csv', %d)" % len(raw))
    expect(page.locator("#toast")).to_contain_text("people.csv is ready", timeout=8000)
    expect(page.get_by_text("people.csv").first).to_be_visible()


def test_unreadable_shared_file_shows_an_error(phone):
    page = native_phone(phone).open("/")
    expect(page.locator(".tool-card").first).to_be_visible()
    page.evaluate("ggReceiveFile('missing', 'x.csv', 'text/csv', 10)")
    expect(page.locator("#toast")).to_contain_text("Couldn't read that file")
    assert ["close", "missing"] in calls(page, "close")


def test_play_rating_card_after_fifth_download(phone):
    page = native_phone(phone).open("/#/tool/remove_duplicates")
    page.evaluate("localStorage.setItem('gg.rating', JSON.stringify({rated: Date.now(), done: 4}))")
    page.click('[data-action="sample"]')
    page.wait_for_selector("#pv table")
    page.click("#apply")
    page.select_option("#fmt", "csv")
    page.click('[data-action="download"]')
    wait_for_call(page, "review")
    expect(page.locator("dialog.rate")).to_have_count(0)  # already rated: our own question isn't shown


def test_website_is_unchanged(phone):
    page = phone.open("/")
    expect(page.locator(".tool-card").first).to_be_visible()
    assert page.evaluate("typeof window.GGNative") == "undefined"
