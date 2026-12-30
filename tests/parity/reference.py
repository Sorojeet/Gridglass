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
from gridglass.engine.pipeline import build, distinct_values, open_source, preview, profile, summary
from gridglass.engine.steps import parse_steps

OPS = ["remove_duplicates", "trim", "change_case", "remove_blank_rows", "remove_columns", "keep_columns",
       "rename_columns", "filter_rows", "sort_rows", "select_rows", "keep_rows",
       "replace_values", "fill_blanks", "update_rows", "change_type", "split_column", "add_column", "add_column",
       "merge", "stack", "pivot", "pivot", "unpivot"]
OTHERS: list[str] = []  # ids of the other files a case may merge or stack (set per case)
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


def _js_order(d: dict) -> dict:
    """Keys in the order a JavaScript object keeps them (names like "2024" first), as the app sends them."""
    index = [k for k in d if k.isascii() and k.isdigit() and (k == "0" or k[0] != "0") and int(k) < 2**32 - 1]
    return {**{k: d[k] for k in sorted(index, key=int)}, **{k: v for k, v in d.items() if k not in index}}


def _step(df):
    s = _one_step(df)
    for k in ("mapping", "columns"):
        if isinstance(s.get(k), dict):
            s[k] = _js_order(s[k])
    return s


def _one_step(df):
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
    if op == "keep_rows":
        return {"op": op, "position": random.choice(["top", "bottom"]), "count": random.randint(1, 40)}
    return _new_step(df, op)


def _texty():
    return random.choice(["High", "Low", "1", "2.5", "", " x ", "1,000", "Paid", "0", "-3", "abc", "TRUE", "2026-03-05"])


def _cell_value(v):
    """A value as the app lists it (pipeline._cell)."""
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v


def _new_step(df, op):
    cols = df.columns
    schema = df.schema
    texts = [c for c, t in schema.items() if t == pl.String]
    nums = [c for c, t in schema.items() if t.is_numeric()]
    dates = [c for c, t in schema.items() if t.is_temporal()]
    anyc = lambda pool: random.choice(pool) if pool and random.random() < .85 else random.choice(cols)
    if op == "replace_values":
        if random.random() < .25:
            return {"op": op, "columns": _some(texts or cols), "action": "clean",
                    "clean": random.choice(["special", "digits", "letters", "email_domain", "first_word", "last_word"])}
        c = random.choice(cols)
        vals = df.get_column(c).drop_nulls().to_list()
        find = str(_cell_value(random.choice(vals))) if vals and random.random() < .7 else _texty()
        part = random.random() < .4
        if part and find and random.random() < .5:
            find = find[: random.randint(1, len(find))]
        return {"op": op, "columns": [c] if random.random() < .7 else _some(cols), "find": find, "replace": _texty(),
                "match": "part" if part else "whole", "case_sensitive": random.random() < .5}
    if op == "fill_blanks":
        s = {"op": op, "method": random.choice(["value", "value", "down", "up"]), "value": _texty() or "0"}
        if random.random() < .6:
            s["columns"] = _some(cols)
        return s
    if op == "update_rows":
        c = random.choice(cols)
        vals = df.get_column(c).drop_nulls().to_list()
        s = {"op": op, "column": c, "set_to": random.choice(["value", "value", "column", "blank"]),
             "conditions": [_condition(df) for _ in range(random.randint(0, 2))], "match": random.choice(["all", "any"])}
        s["value"] = str(_cell_value(random.choice(vals))) if vals and random.random() < .6 else _texty()
        if s["set_to"] == "column":
            s["from_column"] = random.choice(cols)
        return s
    if op == "change_type":
        return {"op": op, "columns": {c: random.choice(["text", "integer", "decimal", "boolean", "integer", "decimal"])
                                      for c in _some(cols, random.randint(1, 2))}}
    if op == "split_column":
        s = {"op": op, "column": anyc(texts), "delimiter": random.choice([",", " ", "-", "/", ";", "a", ", ", "0"]),
             "parts": random.randint(2, 4), "keep_original": random.random() < .4, "trim_parts": random.random() < .7}
        if random.random() < .3:
            s["names"] = [random.choice(["A", "B", "Part", s["column"], "C"]) + str(i) for i in range(s["parts"])]
        return s
    if op == "add_column":
        mode = random.choice(["constant", "combine", "math", "math", "running_total", "rank", "percent", "if_then",
                              "date_part", "ranges", "text", "text"])
        s = {"op": op, "name": random.choice(["New", "Total", "X", cols[0]]), "mode": mode}
        if mode == "constant":
            s["value"] = random.choice(["India", "", "1", True])
        elif mode == "combine":
            s["columns"] = _some(cols, random.randint(1, 3))
            s["separator"] = random.choice([" ", "-", "", ", "])
        elif mode == "math":
            s["left"] = anyc(nums)
            s["operator"] = random.choice(["+", "-", "*", "/"])
            if random.random() < .5:
                s["right_column"] = anyc(nums)
            else:
                s["right_value"] = random.choice([0, 1, 2.5, -3, 100, 0.1])
        elif mode in ("running_total", "rank", "percent"):
            s["left"] = anyc(nums)
            if random.random() < .4:
                s["within"] = _some(cols, 1)
            s["descending"] = random.random() < .6
        elif mode == "if_then":
            s["rules"] = [{**_condition(df), "then": _texty()} for _ in range(random.randint(1, 3))]
            s["otherwise"] = _texty()
        elif mode == "date_part":
            s["left"] = anyc(dates)
            s["part"] = random.choice(["year", "month", "month_name", "quarter", "weekday", "day", "week", "year_month", "fy"])
        elif mode == "ranges":
            s["left"] = anyc(nums)
            s["breaks"] = sorted(set(random.choice([0, 10, 100, 1000, 0.5, 1e5, 1234567.5, -50]) for _ in range(random.randint(1, 3))))
            if random.random() < .3:
                s["labels"] = [f"R{i}" for i in range(len(s["breaks"]) + 1)]
        else:
            s["left"] = random.choice(cols)
            f = random.choice(["first", "last", "middle", "before", "after", "between", "word", "length", "find", "pad"])
            s["func"] = f
            s["count"] = random.randint(1, 5)
            s["start"] = random.randint(1, 4)
            s["find_text"] = random.choice(["a", "-", " ", "1", "A", "/", "e"])
            s["end_text"] = random.choice(["a", "-", " ", "0"])
            s["from_end"] = random.random() < .4
            s["if_missing"] = random.choice(["blank", "all"])
            s["ignore_case"] = random.random() < .4
            s["pad_with"] = random.choice(["0", " ", "x"])
        return s
    if op == "merge":
        other = random.choice(OTHERS)
        oschema = _OTHER_SCHEMAS[other]
        ocols = list(oschema)
        if not ocols:
            return {"op": "keep_rows", "count": 5}
        keys = []
        for _ in range(random.randint(1, 2)):
            left = random.choice(cols)
            right = left if left in ocols and random.random() < .8 else random.choice(ocols)
            keys.append({"left": left, "right": right})
        s = {"op": op, "other": other, "keys": keys, "how": random.choice(["left", "inner", "right", "full", "anti", "semi"]),
             "first_match": random.random() < .6, "suffix": random.choice([" (2)", "_x"])}
        if random.random() < .3:
            s["columns"] = random.sample(ocols, random.randint(1, len(ocols)))
        return s
    if op == "stack":
        s = {"op": op, "others": random.sample(OTHERS, random.randint(1, min(2, len(OTHERS))))}
        if random.random() < .5:
            s["source_column"] = random.choice(["Source", "File", cols[0]])
            s["this_name"] = random.choice(["Mine", None])
            s["other_names"] = random.choice([["B"], None, ["", "C"]])
        return s
    if op == "pivot":
        rows = _some(cols, random.randint(1, 2))
        s = {"op": op, "rows": rows}
        rest = [c for c in cols if c not in rows]
        if rest and random.random() < .4:
            s["columns"] = random.choice(rest)
        aggs = []
        for _ in range(random.randint(0, 3)):
            f = random.choice(["sum", "average", "min", "max", "median", "count", "count_distinct", "first", "last", "count_rows",
                               "sum", "average"])
            a = {"func": f}
            if f != "count_rows":
                a["column"] = anyc(nums) if f in ("sum", "average", "median") else random.choice(cols)
            if random.random() < .15:
                a["name"] = random.choice(["Amt", "N"])
            aggs.append(a)
        s["values"] = aggs
        s["totals"] = random.random() < .5
        if random.random() < .3:
            s["filters"] = [_condition(df)]
        if random.random() < .4:
            names = [a.get("name") or ("Count" if a["func"] == "count_rows" else None) for a in aggs]
            s["sort_by"] = random.choice(["rows"] + [n for n in names if n] + (["Count"] if not aggs else []))
            s["descending"] = random.random() < .5
        left = [c for c in rest if c != s.get("columns")]
        if left and random.random() < .2:
            rf = random.choice(left)
            vals = df.get_column(rf).drop_nulls().unique(maintain_order=True).to_list()
            s["report_filter"] = rf
            s["report_values"] = [_cell_value(v) for v in vals[: random.randint(0, 3)]]
        elif left and random.random() < .15:
            s["pages"] = random.choice(left)
        return s
    if op == "unpivot":
        if random.random() < .35:
            s = {"op": op, "mode": "transpose"}
            if random.random() < .6:
                s["header"] = random.choice(cols)
            return s
        keep = _some(cols, random.randint(1, max(1, len(cols) - 1)))
        s = {"op": op, "keep": keep}
        rest = [c for c in cols if c not in keep]
        if rest and random.random() < .4:
            s["columns"] = _some(rest)
        if random.random() < .3:
            s["attribute_name"] = random.choice(["Month", "Value", keep[0]])
            s["value_name"] = random.choice(["Amount", "Value"])
        return s
    raise AssertionError(op)


_OTHER_SCHEMAS: dict[str, dict] = {}


def xlsx_summary(path) -> dict:
    """What matters in an .xlsx download: every cell, the frozen header, the table, the number formats."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ws = openpyxl.load_workbook(path)["Data"]
    rows = [[v.isoformat() if hasattr(v, "isoformat") else v for v in r] for r in ws.iter_rows(values_only=True)]
    fmts = [ws.cell(2, c + 1).number_format for c in range(ws.max_column)] if ws.max_row > 1 else []
    return {"rows": rows, "freeze": ws.freeze_panes, "tables": len(ws.tables), "fmts": fmts}


def other_id(cid: str) -> str:
    """A file id (22 characters) standing for another generated file."""
    return "o" + cid.rjust(21, "0")


def reference(folder: str, seed: int) -> dict:
    random.seed(seed)
    out = {}
    files = sorted(glob.glob(os.path.join(folder, "*.bin")))
    sources: dict[str, str] = {}  # other id -> parquet, for Merge and Stack
    store = tempfile.mkdtemp()
    for f in files:
        cid = os.path.basename(f)[:-4]
        try:
            dest = os.path.join(store, f"{cid}.parquet")
            ingest(f, "data." + json.load(open(f[:-4] + ".json"))["ext"], dest)
            sources[other_id(cid)] = dest
            _OTHER_SCHEMAS[other_id(cid)] = dict(open_source(dest).collect_schema())
        except Exception:  # noqa: BLE001 - a file the server can't read is no use to merge
            pass
    resolve = lambda i: open_source(sources[i])  # noqa: E731
    for f in files:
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
        # Merge and Stack use this file itself (so keys match) or a few others.
        OTHERS[:] = [other_id(cid)] * 3 + random.sample(sorted(sources), min(2, len(sources)))
        OTHERS[:] = [o for o in OTHERS if o in sources] or [other_id(cid)]
        df = open_source(src).collect()
        steps = []
        for _ in range(random.randint(1, 4)):
            steps.append(_step(df))
            try:
                df = build(open_source(src), parse_steps(steps), resolve=resolve).collect()
            except Exception:  # noqa: BLE001
                break
        res["steps"] = steps
        res["others"] = sorted({o[-5:] for o in json.dumps(steps).split('"') if o in sources})
        try:
            parsed = parse_steps(steps)
            r = build(open_source(src), parsed, resolve=resolve)
            col = random.choice(r.collect_schema().names())
            from gridglass.engine.health import check
            res.update(normalized=[s.model_dump(mode="json") for s in parsed], preview=preview(r, 100000), health=check(r),
                       page=preview(r, 7, 3), profile=profile(r), summary=summary(r), values_col=col, values=distinct_values(r, col, None, 5))
            if parsed[-1].op == "update_rows":
                before = build(open_source(src), parsed[:-1], resolve=resolve)
                res["matched"] = parsed[-1].matched(before, before.collect_schema())
            decimals = 2 if any(s.op == "pivot" for s in parsed) else None
            for fmt in ("csv", "json", "xlsx"):
                path = os.path.join(work, f"o.{fmt}")
                export(r, fmt, path, decimals=decimals)
                res[fmt] = xlsx_summary(path) if fmt == "xlsx" else open(path, "rb").read().decode("utf-8")
        except GridglassError as e:
            res["error"] = e.to_dict()
        except Exception as e:  # noqa: BLE001
            res["crash"] = f"{type(e).__name__}: {e}"[:200]
    return out
