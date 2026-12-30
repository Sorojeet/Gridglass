"""The phone engine (gridglass/static/js/local), on in the Android app: CSV files and the common tools are
handled on the phone, with the server's exact results; anything else moves the file to the server."""
from __future__ import annotations

import csv
import io
import json

import openpyxl
from playwright.sync_api import expect

LOCAL = "try { localStorage.setItem('gg.engine', 'local'); } catch (e) {}"

ORDERS = ("Order ID,Customer,City,Amount,Order date\n"
          "1001,Asha Rao, Pune ,\"₹1,250.50\",05/03/2026\n"
          "1002,Ravi Kumar,Delhi,800,2026-03-07\n"
          "1001,Asha Rao, Pune ,\"₹1,250.50\",05/03/2026\n"
          "1003,meena IYER,Goa,\"(120)\",12-03-2026\n"
          "1004,Ravi Kumar,Delhi,\"12,34,567\",\n")

KEPT_ON_PHONE = """() => new Promise((done) => {
  const req = indexedDB.open('gridglass-local', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
  req.onsuccess = () => { const s = req.result.transaction('files').objectStore('files').getAll(); s.onsuccess = () => done(s.result.map((r) => r.meta)); };
  req.onerror = () => done([]);
})"""


def on_phone(phone):
    """The phone engine on, and every request to the server's files recorded."""
    phone.ctx.add_init_script(LOCAL)
    phone.server_calls = []
    phone.ctx.on("request", lambda r: "/api/v1/files" in r.url and phone.server_calls.append(f"{r.method} {r.url}"))
    return phone


def open_csv(page, tmp_path, text=ORDERS, name="orders.csv", tool="remove_duplicates"):
    path = tmp_path / name
    path.write_bytes(text.encode("utf-8"))
    page.goto(page.url.split("#")[0] + f"#/tool/{tool}")
    page.set_input_files("#file", str(path))
    page.wait_for_selector("#pv table")
    return path


def apply(page):
    expect(page.locator("#apply")).to_be_enabled()
    page.click("#apply")
    expect(page.locator(".done h1")).to_be_visible()


def download(page, fmt):
    page.select_option("#fmt", fmt)
    with page.expect_download() as dl:
        page.click('[data-action="download"]')
    return dl.value


def test_csv_and_common_tools_never_leave_the_phone(phone, tmp_path):
    page = on_phone(phone).open("/")
    page.route("**/api/v1/files**", lambda route: route.abort())  # no server for files at all
    open_csv(page, tmp_path)
    expect(page.locator("#pv")).to_contain_text("Asha Rao")
    apply(page)
    expect(page.locator(".done")).to_contain_text("4 rows")
    got = download(page, "csv")
    assert got.suggested_filename == "orders-gridglass.csv"
    text = open(got.path(), encoding="utf-8-sig").read()
    assert text.splitlines()[0] == "Order ID,Customer,City,Amount,Order date" and len(text.splitlines()) == 5
    assert "1250.5" in text and "2026-03-05" in text  # ₹ amounts became numbers, day-first dates became dates
    xlsx = tmp_path / "out.xlsx"
    download(page, "xlsx").save_as(xlsx)
    ws = openpyxl.load_workbook(xlsx)["Data"]
    assert ws["A1"].value == "Order ID" and ws.freeze_panes == "A2" and list(ws.tables)
    assert ws["D2"].value == 1250.5 and ws["E2"].number_format.startswith("yyyy-mm-dd")
    assert phone.server_calls == []


def test_phone_result_matches_the_server(phone, tmp_path):
    page = on_phone(phone).open("/")
    path = open_csv(page, tmp_path, tool="sort_rows")
    apply(page)
    mine = open(download(page, "csv").path(), encoding="utf-8").read()
    [meta] = page.evaluate(KEPT_ON_PHONE)
    # The same file and steps on the server:
    up = page.request.post(f"{phone.base}/api/v1/files", multipart={"file": {"name": "orders.csv", "mimeType": "text/csv", "buffer": path.read_bytes()}})
    sid = up.json()["file"]["id"]
    put = page.request.put(f"{phone.base}/api/v1/files/{sid}/steps", data=json.dumps({"steps": meta["steps"]}), headers={"Content-Type": "application/json"})
    assert put.ok and put.json()["file"]["steps"] == meta["steps"]  # same steps, same defaults filled in
    theirs = page.request.get(f"{phone.base}/api/v1/files/{sid}/export?format=csv").text()
    assert mine == theirs


def test_a_tool_only_the_server_has_moves_the_file_there(phone, tmp_path):
    phone = on_phone(phone)
    page = phone.open("/")
    open_csv(page, tmp_path)
    apply(page)                                           # remove duplicates, on the phone
    [meta] = page.evaluate(KEPT_ON_PHONE)
    local_id = meta["id"]
    assert phone.server_calls == []
    download(page, "pdf")                                 # PDF isn't made on the phone
    uploads = [c for c in phone.server_calls if c.startswith("POST") and c.endswith("/api/v1/files")]
    assert len(uploads) == 1                              # moved once, with its steps
    assert page.evaluate("sessionStorage.getItem('gg.file')") == local_id  # the app still knows it by one id
    assert page.evaluate(KEPT_ON_PHONE) == []             # and the phone no longer keeps a copy


def test_pivot_and_merge_stay_on_the_phone(phone, tmp_path):
    page = on_phone(phone).open("/")
    page.route("**/api/v1/files**", lambda route: route.abort())  # no server for files at all
    open_csv(page, tmp_path, tool="pivot")
    page.click('[data-col-none="rows"]')
    page.click('[data-field="rows"] [data-col="City"]')
    page.select_option("#a0c", "Amount")
    apply(page)
    expect(page.locator(".done h1")).to_have_text("Pivot table ready — 4 rows")  # 3 cities + Grand Total
    text = open(download(page, "csv").path(), encoding="utf-8-sig").read().splitlines()
    assert text == ["City,Sum of Amount", " Pune ,2501.00", "Delhi,1235367.00", "Goa,-120.00", "Grand Total,1237748.00"]
    # Merge with a second file that's also on the phone.
    other = tmp_path / "zones.csv"
    other.write_text("Place,Zone\nDelhi,North\nGoa,West\n")
    page = phone.ctx.new_page()                           # a new tab: no file open yet
    page.route("**/api/v1/files**", lambda route: route.abort())
    page.goto(phone.base + "/")
    open_csv(page, tmp_path, tool="merge")
    page.set_input_files("#file2", str(other))
    expect(page.locator(".file-chip.second")).to_contain_text("zones.csv")
    page.select_option("#k0l", "City")
    page.select_option("#k0r", "Place")
    apply(page)
    text = open(download(page, "csv").path(), encoding="utf-8-sig").read().splitlines()
    assert text[0].endswith(",Zone") and sum(line.endswith(",North") for line in text) == 2
    assert phone.server_calls == []


def test_excel_and_the_data_check_stay_on_the_phone(phone, tmp_path):
    page = on_phone(phone).open("/#/tool/trim")
    wb = openpyxl.Workbook()
    wb.active.title = "Notes"
    wb.active.append(["nothing here"])
    ws = wb.create_sheet("People")
    ws.append(["Staff list"])
    ws.append([])
    ws.append(["Name", "City", "Joined", "Salary"])
    ws.append(["Asha", " Pune ", __import__("datetime").date(2024, 4, 1), 52000])
    ws.append(["Ravi", "pune", __import__("datetime").date(2023, 11, 15), 61000.5])
    ws.append(["Asha", " Pune ", __import__("datetime").date(2024, 4, 1), 52000])
    wb.save(tmp_path / "people.xlsx")
    page.set_input_files("#file", str(tmp_path / "people.xlsx"))
    page.wait_for_selector("#pv table")
    page.select_option("#sheet", "People")                # the second sheet: its title row is skipped
    expect(page.locator("#pv thead")).to_contain_text("Joined")
    expect(page.locator("#pv tbody")).to_contain_text("2024-04-01")
    page.click('[data-action="check"]')                   # the data check, on the phone too
    expect(page.locator("#health")).to_contain_text("Looked at all 3 rows")
    expect(page.locator("#health")).to_contain_text("1 row is an exact copy of another row.")
    assert phone.server_calls == []
    assert [m["sheet"] for m in page.evaluate(KEPT_ON_PHONE)] == ["People"]


def test_file_on_the_phone_survives_a_restart(phone, tmp_path):
    phone = on_phone(phone)
    page = phone.open("/")
    open_csv(page, tmp_path)
    apply(page)
    page.reload()
    page.goto(phone.base + "/#/tool/sort_rows")
    page.wait_for_selector("#pv table")
    expect(page.locator("body")).to_contain_text("orders.csv")
    assert phone.server_calls == []


def test_phone_files_expire_after_an_hour(phone, tmp_path):
    phone = on_phone(phone)
    page = phone.open("/")
    open_csv(page, tmp_path)
    page.evaluate("""() => new Promise((done) => {
      const req = indexedDB.open('gridglass-local', 1);
      req.onsuccess = () => {
        const s = req.result.transaction('files', 'readwrite').objectStore('files');
        const all = s.getAll();
        all.onsuccess = () => { for (const r of all.result) { r.meta.expires_at = '2000-01-01T00:00:00.000000+00:00'; s.put(r); } done(); };
      };
    })""")
    page.reload()
    page.goto(phone.base + "/#/tool/sort_rows")
    expect(page.locator("label[for=file]")).to_be_visible()
    assert page.evaluate(KEPT_ON_PHONE) == []


def test_bad_file_message_is_the_servers(phone, tmp_path):
    phone = on_phone(phone)
    page = phone.open("/#/tool/trim")
    (tmp_path / "empty.csv").write_bytes(b"  \n\n")
    page.set_input_files("#file", str(tmp_path / "empty.csv"))
    expect(page.locator("#toast")).to_contain_text("This file is empty.")
    assert phone.server_calls == []


def test_filter_values_and_column_stats_on_the_phone(phone, tmp_path):
    phone = on_phone(phone)
    page = phone.open("/")
    open_csv(page, tmp_path, tool="filter_rows")
    page.route("**/api/v1/files**", lambda route: route.abort())
    page.wait_for_selector("#pv table")
    rows = list(csv.reader(io.StringIO(ORDERS)))
    expect(page.locator("#pv")).to_contain_text(rows[1][1])
    assert phone.server_calls == []


ENGINE_MODE = "async () => (await import('/static/js/local/shim.js')).engineMode"


def test_a_big_file_is_read_in_the_background(phone, tmp_path):
    page = on_phone(phone).open("/")
    rows = "\n".join(f"{i},Customer {i % 900},{(i * 7919) % 100000 / 100},2026-{1 + i % 12:02d}-{1 + i % 28:02d}"
                     for i in range(150_000))
    open_csv(page, tmp_path, text="Order,Customer,Amount,Date\n" + rows, name="big.csv", tool="pivot")
    assert page.evaluate(ENGINE_MODE) == "worker"
    expect(page.locator("body")).to_contain_text("1,50,000 rows")
    # The screen keeps drawing while the phone works out a pivot of every customer.
    page.evaluate("""() => { window.__frames = 0; const tick = () => { window.__frames++; requestAnimationFrame(tick); };
                             requestAnimationFrame(tick); }""")
    page.click('[data-col-none="rows"]')
    page.click('[data-field="rows"] [data-col="Customer"]')
    apply(page)
    expect(page.locator(".done h1")).to_have_text("Pivot table ready — 901 rows")  # 900 customers + Grand Total
    assert page.evaluate("window.__frames") > 5
    assert phone.server_calls == []


def test_without_workers_the_engine_runs_in_the_page(phone, tmp_path):
    phone.ctx.add_init_script("delete window.Worker;")
    page = on_phone(phone).open("/")
    open_csv(page, tmp_path)
    assert page.evaluate(ENGINE_MODE) == "page"
    apply(page)
    expect(page.locator(".done h1")).to_have_text("1 duplicate row removed")
    assert phone.server_calls == []
