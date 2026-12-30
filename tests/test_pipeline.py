from __future__ import annotations

import json

import polars as pl

from gridglass.engine import build, open_source, preview, profile, run, summary
from gridglass.engine.io import export
from gridglass.engine.steps import parse_steps


def test_preview_is_json_ready_and_limited(orders):
    data = preview(orders, limit=3)
    assert [c["name"] for c in data["columns"]][:2] == ["Order ID", "Customer"]
    assert {c["name"]: c["type"] for c in data["columns"]}["Date"] == "date"
    assert len(data["rows"]) == 3 and data["total_rows"] == 6 and data["truncated"] is True
    assert data["rows"][0][4] == "2026-01-05"
    json.dumps(data)  # must not raise


def test_preview_drops_nan():
    data = preview(pl.LazyFrame({"x": [float("nan"), 1.5]}))
    assert data["rows"] == [[None], [1.5]]


def test_profile(orders):
    cols = {c["name"]: c for c in profile(orders)}
    assert cols["Customer"]["blanks"] == 1           # null only; "" is text
    assert cols["City"]["distinct"] == 3
    assert cols["City"]["examples"] == ["Pune", "Delhi", "Mumbai"]
    assert cols["Amount"]["type"] == "decimal" and cols["Order ID"]["type"] == "integer"


def test_run_from_parquet(tmp_path, orders):
    src = tmp_path / "data.parquet"
    orders.collect().write_parquet(src)
    out = run(src, [{"op": "remove_duplicates"}, {"op": "keep_columns", "columns": ["City"]}]).collect()
    assert out.shape == (5, 1)


def test_summary_of_every_column():
    lf = pl.LazyFrame({"n": [1.0, 2.0, 9.0, None, float("nan")], "t": ["a", "b", "a", None, "a"], "same": [3, 3, 3, 3, 3],
                       "none": pl.Series([None] * 5, dtype=pl.String)})
    n, t, same, none = summary(lf)
    assert (n["min"], n["max"], n["blanks"], n["bars"]) == (1.0, 9.0, 1, [1, 1, 0, 0, 0, 0, 0, 1])
    assert (t["min"], t["distinct"], t["blanks"], t["bars"]) == (None, 2, 1, [3, 1])
    assert (same["min"], same["max"], same["distinct"], same["bars"]) == (3, 3, 1, [])
    assert (none["blanks"], none["distinct"], none["bars"]) == (5, 0, [])
    json.dumps([n, t, same, none])
    assert summary(pl.LazyFrame()) == []


def test_download_keeps_the_previews_row_order(tmp_path):
    """Polars' optimizer used to drop the pivot's row order when a type change followed it."""
    pl.DataFrame({"k": [None, "a", "true", "b", "c", "d", "e", "g"]}).write_parquet(tmp_path / "k.parquet")
    steps = parse_steps([{"op": "pivot", "rows": ["k"], "values": [{"func": "count_rows"}]},
                         {"op": "change_type", "columns": {"k": "boolean"}}, {"op": "remove_columns", "columns": ["Count"]}])
    out = build(open_source(tmp_path / "k.parquet"), steps)
    export(out, "csv", tmp_path / "k.csv")
    lines = (tmp_path / "k.csv").read_text(encoding="utf-8-sig").splitlines()
    assert lines == ["k", "", "", "true", "", "", "", "", ""]
    assert [r[0] for r in preview(out)["rows"]] == [None, None, True, None, None, None, None, None]
