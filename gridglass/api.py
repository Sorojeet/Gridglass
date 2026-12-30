"""REST API, mounted at /api/v1.

    GET    /config                         upload limit, retention, preview size
    GET    /tools                          every tool, its category and its option schema
    POST   /files                          upload (multipart "file", optional "sheet")
    GET    /files/<id>                     metadata and saved steps
    DELETE /files/<id>                     delete now
    PUT    /files/<id>/sheet               switch the sheet of a .xlsx/.xls {"sheet": "..."} (clears steps)
    GET    /files/<id>/top                 the first rows exactly as in the file, to choose the header row
    GET    /files/<id>/health              common problems (copies, blanks, stray spaces…) with one-step fixes
    PUT    /files/<id>/header              {"row": n} use row n (0 = first) as headers; {"row": null} = none (clears steps)
    GET    /files/<id>/preview             preview with the saved steps (?limit=&offset= to page)
    POST   /files/<id>/preview             preview a draft {"steps": [...]} without saving
    POST   /files/<id>/summary             what each column of a draft holds: blanks, distinct, min, max, bars
    GET    /files/<id>/columns             column stats after the saved steps (?upto=n: after the first n)
    GET    /files/<id>/values?column=      distinct values of a column with counts (filter dropdown)
    PUT    /files/<id>/steps               replace all steps {"steps": [...]}
    POST   /files/<id>/steps               append one step {...}
    DELETE /files/<id>/steps               remove all steps
    DELETE /files/<id>/steps/<n>           remove step n (undo)
    GET    /files/<id>/export?format=csv   download the result (csv | xlsx | json | pdf);
                                           &split_by=<column>: one sheet (.xlsx) / page (PDF) per value
                                           &drop_split=1: leave that column out of each part
    GET    /files/<id>/sheets              a workbook's sheets with their rows and columns
    GET    /files/<id>/rows                every row after the saved steps, for editing (up to EDIT_ROWS)
    GET    /files/<id>/export-sheets?format=xlsx  each sheet of the workbook as its own file, in a .zip
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from flask import Blueprint, current_app, jsonify, request, send_file

from .engine import (OPS, ExportError, GridglassError, IngestError, InvalidStepsError, build, distinct_values,
                     open_source, parse_steps, preview, profile, summary)
from .engine.io import EXPORT_FORMATS, export
from .engine.steps import DECIMALS, UpdateRows
from .limits import from_config, limiter
from .storage import NotFound, Store

bp = Blueprint("api", __name__, url_prefix="/api/v1")
limiter.limit(from_config("RATE_LIMIT_API"))(bp)

CATEGORIES = {
    "clean": ["remove_duplicates", "trim", "change_case", "replace_values", "fill_blanks", "remove_blank_rows"],
    "query": ["select_rows", "filter_rows", "keep_rows", "update_rows"],
    "shape": ["remove_columns", "keep_columns", "rename_columns", "sort_rows",
              "change_type", "split_column", "add_column"],
    "combine": ["merge", "stack"],
    "summarize": ["pivot", "unpivot"],
}
MIMETYPES = {
    "csv": "text/csv",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "json": "application/json",
    "pdf": "application/pdf",
    "zip": "application/zip",
}


def store() -> Store:
    return current_app.extensions["gridglass_store"]


def _cfg(key: str):
    return current_app.config[key]


def _steps_and_frame(file_id: str, raw_steps: list[dict[str, Any]]):
    steps = parse_steps(raw_steps, max_steps=_cfg("MAX_STEPS"))
    st = store()

    def resolve(other_id: str):  # another upload used by Merge or Stack; must still exist (not expired)
        st.meta(other_id)
        return open_source(st.source(other_id))

    return steps, build(open_source(st.source(file_id)), steps, resolve=resolve)


def _saved_steps(file_id: str) -> list[dict[str, Any]]:
    """The saved steps, or only the first `?upto=` of them (how the data looked before a step being edited)."""
    steps = store().meta(file_id)["steps"]
    upto = request.args.get("upto")
    if upto is None or upto == "":
        return steps
    try:
        return steps[: max(0, int(upto))]
    except ValueError:
        raise InvalidStepsError("upto must be a number.") from None


def _int_arg(name: str, label: str = "Rows per part") -> int | None:
    value = request.args.get(name)
    if value in (None, ""):
        return None
    try:
        return int(value)
    except ValueError:
        raise ExportError(f"{label} must be a whole number.") from None


def _limit() -> int:
    """Rows per preview: PREVIEW_ROWS by default, at most PAGE_ROWS (one page of the full view)."""
    try:
        return max(1, min(int(request.args.get("limit", _cfg("PREVIEW_ROWS"))), _cfg("PAGE_ROWS")))
    except ValueError:
        return _cfg("PREVIEW_ROWS")


def _offset(limit: int) -> int:
    """Where the page starts. Browsing stops at BROWSE_MAX_ROWS; beyond that people download."""
    try:
        offset = max(0, int(request.args.get("offset", 0)))
    except ValueError:
        return 0
    return min(offset, max(0, _cfg("BROWSE_MAX_ROWS") - limit))


def _page(lf):
    limit = _limit()
    return preview(lf, limit, _offset(limit))


def _body() -> dict[str, Any]:
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise InvalidStepsError("Send a JSON object.")
    return body


def _save(file_id: str, raw_steps: list[dict[str, Any]]):
    """Validate the steps against the data, store them, and return the new state with a preview."""
    steps, lf = _steps_and_frame(file_id, raw_steps)
    meta = store().save_steps(file_id, [s.model_dump(mode="json") for s in steps])
    return jsonify(file=meta, preview=_page(lf))


# ---------------------------------------------------------------------- config & tools

@bp.get("/config")
def client_config():
    """Limits the app shows to users before they upload."""
    c = current_app.config
    return jsonify(max_upload_mb=c["MAX_UPLOAD_MB"], retention_minutes=c["FILE_RETENTION_MINUTES"], edit_rows=c["EDIT_ROWS"],
                   preview_rows=c["PREVIEW_ROWS"], page_rows=c["PAGE_ROWS"], browse_max_rows=c["BROWSE_MAX_ROWS"],
                   export_formats=sorted(EXPORT_FORMATS))


@bp.get("/tools")
def tools():
    out = []
    for category, ops in CATEGORIES.items():
        for op in ops:
            model = OPS[op]
            out.append({
                "op": op,
                "label": model.label,
                "category": category,
                "description": (model.__doc__ or "").strip().splitlines()[0] if model.__doc__ else "",
                "schema": model.model_json_schema(),
            })
    return jsonify(tools=out, export_formats=sorted(EXPORT_FORMATS))


# ---------------------------------------------------------------------- files

@bp.post("/files")
@limiter.limit(from_config("RATE_LIMIT_UPLOADS"))
def upload():
    file = request.files.get("file")
    if file is None or not file.filename:
        raise IngestError("Choose a file to upload.")
    meta = store().create(file.stream, file.filename, sheet=request.form.get("sheet") or None)
    lf = open_source(store().source(meta["id"]))
    return jsonify(file=meta, preview=_page(lf)), 201


@bp.get("/files/<file_id>")
def get_file(file_id):
    return jsonify(file=store().meta(file_id))


@bp.delete("/files/<file_id>")
def delete_file(file_id):
    store().meta(file_id)  # 404 if missing
    store().delete(file_id)
    return "", 204


@bp.put("/files/<file_id>/sheet")
def change_sheet(file_id):
    sheet = _body().get("sheet")
    if not isinstance(sheet, str) or not sheet:
        raise IngestError("Choose a sheet.")
    meta = store().change_sheet(file_id, sheet)
    return jsonify(file=meta, preview=_page(open_source(store().source(file_id))))


@bp.get("/files/<file_id>/top")
def top(file_id):
    meta = store().meta(file_id)
    return jsonify(rows=store().top_rows(file_id), header_row=meta.get("header_row", 0))


@bp.put("/files/<file_id>/header")
def change_header(file_id):
    body = _body()
    if "row" not in body:
        raise IngestError("Choose the row that holds the headers.")
    row = body["row"]
    if row is not None and (not isinstance(row, int) or isinstance(row, bool) or not 0 <= row < 1000):
        raise IngestError("Choose the row that holds the headers.")
    meta = store().change_header(file_id, row)
    return jsonify(file=meta, preview=_page(open_source(store().source(file_id))))


# ---------------------------------------------------------------------- preview & columns

@bp.get("/files/<file_id>/preview")
def get_preview(file_id):
    _, lf = _steps_and_frame(file_id, store().meta(file_id)["steps"])
    return jsonify(preview=_page(lf))


@bp.get("/files/<file_id>/rows")
def all_rows(file_id):
    """Every row after the saved steps, for the row editor. Only for small tables (EDIT_ROWS, 1,000 by default)."""
    _, lf = _steps_and_frame(file_id, store().meta(file_id)["steps"])
    most = _cfg("EDIT_ROWS")
    page = preview(lf, most + 1)
    if page["total_rows"] > most:
        raise GridglassError(f"Adding rows works on tables of up to {most:,} rows. This one has {page['total_rows']:,}. "
                             "Use Filter rows or Split into pages to make it smaller first.", code="too_many_rows")
    return jsonify(rows=page)


@bp.post("/files/<file_id>/preview")
def draft_preview(file_id):
    """Live preview while the user adjusts a tool's options. Nothing is saved."""
    raw = _body().get("steps", store().meta(file_id)["steps"])
    steps, lf = _steps_and_frame(file_id, raw)
    out = {"preview": _page(lf)}
    if steps and isinstance(steps[-1], UpdateRows):  # say how many rows the update picks, before it's applied
        _, before = _steps_and_frame(file_id, raw[:-1])
        out["matched"] = steps[-1].matched(before, before.collect_schema())
    return jsonify(out)


@bp.post("/files/<file_id>/summary")
def draft_summary(file_id):
    """What each column of the previewed result holds, over all its rows (the preview's column summaries)."""
    raw = _body().get("steps", store().meta(file_id)["steps"])
    _, lf = _steps_and_frame(file_id, raw)
    return jsonify(columns=summary(lf))


@bp.get("/files/<file_id>/values")
def column_values(file_id):
    """Distinct values of one column (after the saved steps), for the filter's dropdown. ?column=&q=&limit="""
    column = request.args.get("column", "")
    try:
        limit = max(1, min(int(request.args.get("limit", 200)), 500))
    except ValueError:
        limit = 200
    _, lf = _steps_and_frame(file_id, _saved_steps(file_id))
    return jsonify(distinct_values(lf, column, request.args.get("q") or None, limit))


@bp.get("/files/<file_id>/columns")
def columns(file_id):
    _, lf = _steps_and_frame(file_id, _saved_steps(file_id))
    return jsonify(columns=profile(lf))


@bp.get("/files/<file_id>/health")
def health(file_id):
    """Common problems in the data as it is now (after the saved steps), each with a fix."""
    from .engine.health import check

    _, lf = _steps_and_frame(file_id, _saved_steps(file_id))
    return jsonify(check(lf))


# ---------------------------------------------------------------------- steps

@bp.put("/files/<file_id>/steps")
def replace_steps(file_id):
    store().meta(file_id)
    return _save(file_id, _body().get("steps", []))


@bp.post("/files/<file_id>/steps")
def append_step(file_id):
    current = store().meta(file_id)["steps"]
    return _save(file_id, current + [_body()])


@bp.delete("/files/<file_id>/steps")
def clear_steps(file_id):
    store().meta(file_id)
    return _save(file_id, [])


@bp.delete("/files/<file_id>/steps/<int:index>")
def remove_step(file_id, index):
    current = store().meta(file_id)["steps"]
    if not 0 <= index < len(current):
        raise NotFound(file_id)
    return _save(file_id, current[:index] + current[index + 1:])


# ---------------------------------------------------------------------- export

def _decimals(steps: list[dict]) -> int | None:
    """After a pivot table, decimals are written with exactly two places (1250.50), as the app shows them."""
    return DECIMALS if any(s.get("op") == "pivot" for s in steps) else None


@bp.get("/files/<file_id>/sheets")
def sheets(file_id):
    """Each sheet as it would be opened (header row found automatically): name, rows, columns."""
    from .engine.io import workbook_tables

    tables = workbook_tables(store().workbook(file_id))
    return jsonify(sheets=[{"name": n, "rows": df.height, "columns": df.width} for n, df in tables])


@bp.get("/files/<file_id>/export-sheets")
@limiter.limit(from_config("RATE_LIMIT_EXPORTS"))
def export_each_sheet(file_id):
    """Every sheet of the uploaded workbook as its own file, zipped (the saved steps aren't applied)."""
    from .engine.io import export_sheets

    meta = store().meta(file_id)
    fmt = (request.args.get("format") or "xlsx").lower()
    stem = Path(meta["filename"]).stem or "workbook"
    dest = store().export_path(file_id, "zip")
    export_sheets(store().workbook(file_id), fmt, dest, title=stem, max_pdf_rows=_cfg("MAX_PDF_ROWS"))
    return _send(dest, f"{stem} - sheets.zip", "zip")


@bp.get("/files/<file_id>/export")
@limiter.limit(from_config("RATE_LIMIT_EXPORTS"))
def download(file_id):
    meta = store().meta(file_id)
    fmt = (request.args.get("format") or "csv").lower()
    _, lf = _steps_and_frame(file_id, meta["steps"])
    stem = Path(meta["filename"]).stem or "data"
    split_by = request.args.get("split_by") or None
    split_rows = _int_arg("split_rows")
    files = request.args.get("files") == "1"
    dest = store().export_path(file_id, "zip" if files else fmt if fmt in EXPORT_FORMATS else "out")
    title = (request.args.get("title") or "").strip()[:120] or stem
    columns = request.args.getlist("columns") or None
    export(lf, fmt, dest, title=title, max_pdf_rows=_cfg("MAX_PDF_ROWS"), split_by=split_by, split_rows=split_rows,
           files=files, orientation=request.args.get("orientation") or "auto", columns=columns,
           decimals=_decimals(meta["steps"]), drop_split=request.args.get("drop_split") == "1")
    ext = "zip" if files else fmt
    return _send(dest, f"{stem}-gridglass.{ext}", ext)


def _send(dest: Path, name: str, ext: str):
    """Send an export and leave nothing on disk."""
    fh = open(dest, "rb")
    try:
        dest.unlink()  # the open handle keeps the data readable; nothing is left on disk
    except OSError:     # Windows can't delete open files — clean up when the response closes
        fh.close()
        fh = None
    response = send_file(fh or dest, mimetype=MIMETYPES[ext], as_attachment=True, download_name=name, max_age=0)
    if fh is None:
        response.call_on_close(lambda: dest.unlink(missing_ok=True))
    return response


# ---------------------------------------------------------------------- errors

_STATUS = {"invalid_steps": 400, "bad_file": 400, "step_failed": 422, "export_failed": 422}


@bp.errorhandler(GridglassError)
def _engine_error(exc: GridglassError):
    return jsonify(error=exc.to_dict()), _STATUS.get(exc.code, 422)


@bp.errorhandler(NotFound)
def _not_found(_exc):
    return jsonify(error={"code": "not_found",
                          "message": "This file doesn't exist or has expired. Files are deleted after an hour."}), 404
