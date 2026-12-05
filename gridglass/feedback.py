"""Ratings and feedback from people using Gridglass (the website and the Play Store app).

    POST /api/v1/feedback      {"stars": 1-5, "comment": "...", "source": "android"|"web", "screen": "..."}
    GET  /admin/feedback       every rating, newest first; needs ?token=ADMIN_TOKEN (404 when unset)

Each rating is appended to DATA_DIR/feedback.jsonl, and also sent to FEEDBACK_WEBHOOK_URL when set
(e.g. a Google Apps Script that adds a row to a Google Sheet; see DEPLOY.md). The disk on a hosted
server is wiped on every deploy, so the webhook is the copy to keep. No IP address or file contents
are stored: only what is listed in the privacy policy.
"""
from __future__ import annotations

import json
import logging
import secrets
import threading
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from flask import Blueprint, abort, current_app, jsonify, render_template, request

from . import __version__
from .limits import from_config, limiter

log = logging.getLogger("gridglass")
bp = Blueprint("feedback", __name__)
_lock = threading.Lock()

MAX_COMMENT = 1000
SOURCES = {"android", "web"}


def _path() -> Path:
    return Path(current_app.config["DATA_DIR"]) / "feedback.jsonl"


def _error(message: str, status: int = 400):
    return jsonify(error={"code": "invalid_feedback", "message": message}), status


@bp.post("/api/v1/feedback")
@limiter.limit(from_config("RATE_LIMIT_FEEDBACK"))
def give_feedback():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _error("Send a JSON object.")
    stars = body.get("stars")
    if isinstance(stars, bool) or not isinstance(stars, int) or not 1 <= stars <= 5:
        return _error("Pick from 1 to 5 stars.")
    comment = body.get("comment") or ""
    if not isinstance(comment, str):
        return _error("The comment should be text.")
    comment = comment.strip()
    if len(comment) > MAX_COMMENT:
        return _error(f"Keep the comment under {MAX_COMMENT} characters.")
    source = body.get("source") if body.get("source") in SOURCES else "web"
    screen = body.get("screen") if isinstance(body.get("screen"), str) else ""
    entry = {
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "stars": stars,
        "comment": comment,
        "source": source,
        "screen": screen[:40],
        "version": __version__,
    }
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock, path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    url = current_app.config.get("FEEDBACK_WEBHOOK_URL")
    if url:
        threading.Thread(target=_forward, args=(url, entry), daemon=True).start()
    return jsonify(ok=True), 201


def _forward(url: str, entry: dict[str, Any]) -> None:
    """Send a rating to the webhook; a failure is logged and never reaches the person rating."""
    req = urllib.request.Request(url, data=json.dumps(entry).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except Exception as exc:  # noqa: BLE001 - any network problem: keep the local copy, log, move on
        log.warning("Could not send feedback to the webhook: %s", exc)


def read_all(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    entries = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            entries.append(json.loads(line))
        except ValueError:
            continue
    return entries


@bp.get("/admin/feedback")
def admin_feedback():
    token = current_app.config.get("ADMIN_TOKEN", "")
    given = request.args.get("token", "")
    if not token or not secrets.compare_digest(given.encode(), token.encode()):
        abort(404)
    entries = list(reversed(read_all(_path())))
    count = len(entries)
    average = sum(e["stars"] for e in entries) / count if count else 0
    spread = {n: sum(1 for e in entries if e["stars"] == n) for n in range(5, 0, -1)}
    resp = current_app.make_response(render_template(
        "admin_feedback.html", entries=entries, count=count, average=average, spread=spread,
        webhook=bool(current_app.config.get("FEEDBACK_WEBHOOK_URL"))))
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["X-Robots-Tag"] = "noindex"
    resp.headers["Referrer-Policy"] = "no-referrer"
    return resp
