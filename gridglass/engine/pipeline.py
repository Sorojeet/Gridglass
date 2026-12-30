"""Replay a list of steps over a source file, lazily, and produce previews and column profiles."""
from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable

import polars as pl

from .ordered import ORDERED
from .dtypes import friendly_dtype
from .errors import ColumnError, GridglassError, StepError
from .steps import SOURCES, Step, parse_steps


def build(lf: pl.LazyFrame, steps: list[Step], resolve: Callable[[str], pl.LazyFrame] | None = None) -> pl.LazyFrame:
    """Apply each step in order. Errors name the step that failed so the UI can point at it.

    `resolve` turns another upload's id into its data, for steps that combine files (Merge).
    """
    token = SOURCES.set(resolve)
    try:
        for i, step in enumerate(steps):
            try:
                schema = lf.collect_schema()
                lf = step.apply(lf, schema)
            except ColumnError as exc:
                raise StepError(str(exc), step_index=i, op=step.op) from None
            except pl.exceptions.PolarsError as exc:
                raise StepError(f"{step.label} couldn't run on this data: {_short(exc)}", step_index=i, op=step.op) from None
    finally:
        SOURCES.reset(token)
    return lf


def open_source(path: str | Path) -> pl.LazyFrame:
    """Every upload is stored as Parquet (see io.ingest), so scanning it is cheap and lazy."""
    return pl.scan_parquet(path)


def run(source: str | Path, raw_steps: Any, max_steps: int = 200) -> pl.LazyFrame:
    return build(open_source(source), parse_steps(raw_steps, max_steps=max_steps))


def collect(lf: pl.LazyFrame) -> pl.DataFrame:
    try:
        return lf.collect(optimizations=ORDERED)
    except pl.exceptions.PolarsError as exc:
        raise GridglassError(f"Couldn't process the file: {_short(exc)}") from None


def preview(lf: pl.LazyFrame, limit: int = 200, offset: int = 0) -> dict[str, Any]:
    """A page of rows (`offset`, `limit`) plus the total row count, JSON-ready for the grid."""
    page = collect(lf.slice(offset, limit))
    total = collect(lf.select(pl.len())).item()
    return {
        "columns": [{"name": n, "type": friendly_dtype(t)} for n, t in page.schema.items()],
        "rows": [[_cell(v) for v in row] for row in page.iter_rows()],
        "offset": offset,
        "total_rows": total,
        "truncated": total > page.height,
    }


def distinct_values(lf: pl.LazyFrame, column: str, query: str | None = None, limit: int = 200) -> dict[str, Any]:
    """The values in a column with how often each appears — for the filter's value dropdown.

    Sorted A→Z. When there are more than `limit`, the most common ones are kept.
    """
    schema = lf.collect_schema()
    if column not in schema:
        raise GridglassError(f"Column not found: '{column}'.")
    v = pl.col("v")
    base = lf.select(pl.col(column).alias("v")).filter(v.is_not_null())
    if schema[column] == pl.String:
        base = base.filter(v.str.strip_chars() != "")
    if query:
        base = base.filter(v.cast(pl.String).str.to_lowercase().str.contains(query.lower(), literal=True))
    counts = base.group_by("v").agg(pl.len().alias("n"))
    distinct = collect(counts.select(pl.len())).item()
    if distinct > limit:
        counts = counts.sort(["n", "v"], descending=[True, False]).head(limit)
    top = collect(counts.sort("v"))
    return {
        "column": column,
        "type": friendly_dtype(schema[column]),
        "values": [{"value": _cell(val), "count": n} for val, n in top.iter_rows()],
        "distinct": distinct,
        "truncated": distinct > limit,
    }


def profile(lf: pl.LazyFrame, sample: int = 3) -> list[dict[str, Any]]:
    """Per-column stats for the column picker: type, blanks, distinct values, a few examples."""
    schema = lf.collect_schema()
    names = list(schema.names())
    if not names:
        return []
    stats = collect(lf.select(
        [pl.len().alias("__rows")]
        + [pl.col(n).null_count().alias(f"__b{i}") for i, n in enumerate(names)]
        + [pl.col(n).n_unique().alias(f"__u{i}") for i, n in enumerate(names)]
    )).row(0, named=True)
    examples = collect(lf.head(500)).select(
        [pl.col(n).drop_nulls().unique(maintain_order=True).head(sample).implode() for n in names]
    ).row(0)
    return [
        {
            "name": n,
            "type": friendly_dtype(schema[n]),
            "rows": stats["__rows"],
            "blanks": stats[f"__b{i}"],
            "distinct": stats[f"__u{i}"],
            "examples": [_cell(v) for v in examples[i]],
        }
        for i, n in enumerate(names)
    ]


BARS = 8


def summary(lf: pl.LazyFrame) -> list[dict[str, Any]]:
    """What each column holds, over every row, for the preview's column summaries.

    blanks; distinct values (blanks not counted); min and max of numbers and dates; and bars: how many
    values fall in each of 8 equal ranges (numbers, dates), or how often each value appears (up to 8
    different texts or yes/no values), most common first. No bars when there is nothing to compare.
    """
    schema = lf.collect_schema()
    names = list(schema.names())
    if not names:
        return []

    def kind(n: str) -> str:
        t = schema[n]
        if t.is_float():
            return "float"
        if t.is_integer() or t in (pl.Date, pl.Datetime):
            return "exact"
        return "text" if t in (pl.String, pl.Boolean) else "other"

    def values(n: str) -> pl.Expr:
        x = pl.col(n).drop_nulls()
        return x.filter(x.is_finite()) + 0.0 if kind(n) == "float" else x  # (+ 0.0: no "-0")

    exprs = [pl.len().alias("rows")]
    for i, n in enumerate(names):
        exprs += [pl.col(n).null_count().alias(f"b{i}"), pl.col(n).drop_nulls().n_unique().alias(f"u{i}")]
        if kind(n) in ("float", "exact"):
            exprs += [values(n).min().alias(f"lo{i}"), values(n).max().alias(f"hi{i}")]
            exprs += [values(n).to_physical().cast(pl.Float64).min().alias(f"plo{i}"),
                      values(n).to_physical().cast(pl.Float64).max().alias(f"phi{i}")]
    got = collect(lf.select(exprs)).row(0, named=True)

    exprs = []
    for i, n in enumerate(names):
        lo, hi = got.get(f"plo{i}"), got.get(f"phi{i}")
        if lo is not None and hi > lo:
            scale = BARS / (hi - lo)
            if scale and math.isfinite(scale):
                at = ((values(n).to_physical().cast(pl.Float64) - lo) * scale).floor().clip(0, BARS - 1)
                exprs.append(pl.concat_list([(at == b).sum() for b in range(BARS)]).alias(f"bars{i}"))
        elif kind(n) == "text" and 2 <= got[f"u{i}"] <= BARS:
            counts = pl.col(n).drop_nulls().value_counts(sort=True).struct.field("count")
            exprs.append(counts.implode().alias(f"bars{i}"))
    bars = collect(lf.select(exprs)).row(0, named=True) if exprs else {}
    return [
        {
            "name": n,
            "type": friendly_dtype(schema[n]),
            "rows": got["rows"],
            "blanks": got[f"b{i}"],
            "distinct": got[f"u{i}"],
            "min": _cell(got.get(f"lo{i}")),
            "max": _cell(got.get(f"hi{i}")),
            "bars": list(bars.get(f"bars{i}") or []),
        }
        for i, n in enumerate(names)
    ]


def _cell(v: Any) -> Any:
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return None if math.isnan(v) or math.isinf(v) else v
    if isinstance(v, (datetime, date, time)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, timedelta):
        return str(v)
    if isinstance(v, (list, tuple)):
        return [_cell(x) for x in v]
    return str(v)


def _short(exc: Exception, limit: int = 200) -> str:
    text = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__
    return text[:limit]
