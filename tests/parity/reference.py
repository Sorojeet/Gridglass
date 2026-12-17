"""The server's answers for each generated file: how it reads it, and the result of random steps with the
tools the phone runs (preview, column stats, filter values, CSV/JSON/XLSX downloads)."""
from __future__ import annotations

import glob
import json
import os
import random
import tempfile
import warnings

import openpyxl
import polars as pl

from gridglass.engine.errors import GridglassError
from gridglass.engine.io import export, ingest, top_rows
from gridglass.engine.pipeline import build, distinct_values, open_source, preview, profile
from gridglass.engine.steps import parse_steps

OPS = ["remove_duplicates", "trim", "change_case", "remove_blank_rows", "remove_columns", "keep_columns",
       "rename_columns", "filter_rows", "sort_rows", "select_rows", "keep_rows"]
OPERATORS = ["equals", "not_equals", "greater_than", "greater_or_equal", "less_than", "less_or_equal", "contains",
             "not_contains", "starts_with", "ends_with", "is_blank", "not_blank", "in_list"]


def _some(cols, k=None):
    k = k or random.randint(1, max(1, len(cols)))
    return random.sample(cols, min(k, len(cols)))


def _condition(df):
    c = random.choice(df.columns)
    t = df.schema[c]
    op = random.choice(OPERATORS)
    vals = df.get_column(c).drop_nulls().to_list()

    def pick():
        if vals and random.random() < .8:
            v = random.choice(vals)
            if isinstance(v, (int, float)) and not isinstance(v, bool) and random.random() < .5:
                return v
            if hasattr(v, "isoformat"):
                return v.isoformat()[: random.choice([10, 19, 26])]
            s = str(v)
            if t == pl.String and random.random() < .3:
                s = s[: random.randint(0, len(s))].upper()
            return s
        return random.choice(["abc", "1", "0", "true", "", "2026-03-05", "1,234", " 5 "])

    d = {"column": c, "operator": op, "case_sensitive": random.random() < .2}
    if op == "in_list":
        d["value"] = [pick() for _ in range(random.randint(1, 3))]
    elif op not in ("is_blank", "not_blank"):
        d["value"] = pick()
    if op in ("contains", "not_contains", "starts_with", "ends_with") and not isinstance(d.get("value"), str):
        d["value"] = str(d["value"])
    return d


def _step(df):
    cols = df.columns
    op = random.choice(OPS)
    texts = [c for c, t in df.schema.items() if t == pl.String]
    if op == "remove_duplicates":
        s = {"op": op, "keep": random.choice(["first", "last"]), "action": random.choice(["remove", "show", "mark"])}
        if random.random() < .5:
            s["columns"] = _some(cols, random.randint(1, 2))
        return s
    if op == "trim":
        s = {"op": op, "collapse_spaces": random.random() < .5}
        if texts and random.random() < .5:
            s["columns"] = _some(texts)
        return s
    if op == "change_case":
        return {"op": op, "columns": _some(texts or cols), "case": random.choice(["upper", "lower", "title"])}
    if op == "remove_blank_rows":
        s = {"op": op, "when": random.choice(["all_blank", "any_blank"])}
        if random.random() < .5:
            s["columns"] = _some(cols)
        return s
    if op == "remove_columns":
        return {"op": op, "columns": _some(cols, random.randint(1, max(1, len(cols) - 1)))}
    if op == "keep_columns":
        return {"op": op, "columns": _some(cols)}
    if op == "rename_columns":
        return {"op": op, "mapping": {c: random.choice([c + " x", "New", cols[0], c.upper()]) for c in _some(cols, random.randint(1, 2))}}
    if op == "filter_rows":
        return {"op": op, "conditions": [_condition(df) for _ in range(random.randint(1, 3))], "match": random.choice(["all", "any"])}
    if op == "sort_rows":
        return {"op": op, "by": [{"column": c, "descending": random.random() < .5} for c in _some(cols, random.randint(1, 3))]}
    if op == "select_rows":
        s = {"op": op}
        if random.random() < .5:
            s["columns"] = _some(cols)
        if random.random() < .6:
            s["conditions"] = [_condition(df) for _ in range(random.randint(1, 2))]
            s["match"] = random.choice(["all", "any"])
        if random.random() < .5:
            s["order_by"] = random.choice(cols)
            s["descending"] = random.random() < .5
        if random.random() < .5:
            s["take"] = random.choice(["top", "bottom"])
            s["count"] = random.randint(1, 30)
        if random.random() < .3:
            s["distinct"] = True
        return s
    return {"op": op, "position": random.choice(["top", "bottom"]), "count": random.randint(1, 40)}


def xlsx_summary(path) -> dict:
    """What matters in an .xlsx download: every cell, the frozen header, the table, the number formats."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ws = openpyxl.load_workbook(path)["Data"]
    rows = [[v.isoformat() if hasattr(v, "isoformat") else v for v in r] for r in ws.iter_rows(values_only=True)]
    fmts = [ws.cell(2, c + 1).number_format for c in range(ws.max_column)] if ws.max_row > 1 else []
    return {"rows": rows, "freeze": ws.freeze_panes, "tables": len(ws.tables), "fmts": fmts}


def reference(folder: str, seed: int) -> dict:
    random.seed(seed)
    out = {}
    for f in sorted(glob.glob(os.path.join(folder, "*.bin"))):
        cid = os.path.basename(f)[:-4]
        name = "data." + json.load(open(f[:-4] + ".json"))["ext"]
        work = tempfile.mkdtemp()
        src = os.path.join(work, "s.parquet")
        res: dict = {}
        out[cid] = res
        try:
            info = ingest(f, name, src)
            p = preview(open_source(src), 100000)
            res["read"] = {"header_row": info.header_row, "columns": p["columns"], "rows": p["rows"], "top": top_rows(f, name, n=20)}
        except GridglassError as e:
            res["read"] = {"error": e.message}
            continue
        except Exception as e:  # noqa: BLE001 - the server crashing is an answer too (e.g. year 0)
            res["read"] = {"crash": f"{type(e).__name__}: {e}"[:200]}
            continue
        df = open_source(src).collect()
        steps = []
        for _ in range(random.randint(1, 4)):
            steps.append(_step(df))
            try:
                df = build(open_source(src), parse_steps(steps)).collect()
            except Exception:  # noqa: BLE001
                break
        res["steps"] = steps
        try:
            parsed = parse_steps(steps)
            r = build(open_source(src), parsed)
            col = random.choice(r.collect_schema().names())
            res.update(normalized=[s.model_dump(mode="json") for s in parsed], preview=preview(r, 100000),
                       page=preview(r, 7, 3), profile=profile(r), values_col=col, values=distinct_values(r, col, None, 5))
            for fmt in ("csv", "json", "xlsx"):
                path = os.path.join(work, f"o.{fmt}")
                export(r, fmt, path)
                res[fmt] = xlsx_summary(path) if fmt == "xlsx" else open(path, "rb").read().decode("utf-8")
        except GridglassError as e:
            res["error"] = e.to_dict()
        except Exception as e:  # noqa: BLE001
            res["crash"] = f"{type(e).__name__}: {e}"[:200]
    return out
