"""Ratings: POST /api/v1/feedback and the private /admin/feedback page."""
from __future__ import annotations

import json

import pytest

from gridglass import __version__, create_app, feedback
from gridglass.config import TestConfig


@pytest.fixture
def app(tmp_path):
    return create_app(TestConfig, DATA_DIR=tmp_path / "data", ADMIN_TOKEN="secret-token")


def saved(app):
    return feedback.read_all(app.config["DATA_DIR"] / "feedback.jsonl")


def test_rating_is_saved(app):
    r = app.test_client().post("/api/v1/feedback", json={"stars": 4, "comment": "  Needs a VLOOKUP  ",
                                                         "source": "android", "screen": "result"})
    assert r.status_code == 201 and r.get_json() == {"ok": True}
    [e] = saved(app)
    assert e["stars"] == 4 and e["comment"] == "Needs a VLOOKUP" and e["source"] == "android"
    assert e["screen"] == "result" and e["version"] == __version__ and e["at"]
    assert set(e) == {"at", "stars", "comment", "source", "screen", "version"}  # nothing else, no IP


def test_comment_is_optional_and_unknown_source_is_web(app):
    assert app.test_client().post("/api/v1/feedback", json={"stars": 5, "source": "ios"}).status_code == 201
    [e] = saved(app)
    assert e["comment"] == "" and e["source"] == "web"


@pytest.mark.parametrize("body", [
    {}, {"stars": 0}, {"stars": 6}, {"stars": "5"}, {"stars": True}, {"stars": 3.5},
    {"stars": 3, "comment": 7}, {"stars": 3, "comment": "x" * 1001}, [1, 2],
])
def test_bad_rating_is_refused(app, body):
    r = app.test_client().post("/api/v1/feedback", json=body)
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "invalid_feedback"
    assert saved(app) == []


def test_rating_goes_to_the_webhook(tmp_path, monkeypatch):
    sent = []
    monkeypatch.setattr(feedback, "_forward", lambda url, entry: sent.append((url, entry)))
    monkeypatch.setattr(feedback.threading, "Thread",
                        lambda target, args, daemon: type("T", (), {"start": lambda self: target(*args)})())
    app = create_app(TestConfig, DATA_DIR=tmp_path / "data", FEEDBACK_WEBHOOK_URL="https://example.com/hook")
    app.test_client().post("/api/v1/feedback", json={"stars": 2, "comment": "slow"})
    assert sent and sent[0][0] == "https://example.com/hook" and sent[0][1]["stars"] == 2


def test_webhook_failure_is_only_logged(caplog):
    feedback._forward("http://127.0.0.1:9/nothing-here", {"stars": 1})
    assert "Could not send feedback" in caplog.text


def test_admin_page_needs_the_token(app):
    c = app.test_client()
    assert c.get("/admin/feedback").status_code == 404
    assert c.get("/admin/feedback?token=wrong").status_code == 404


def test_admin_page_is_off_without_a_token(tmp_path):
    app = create_app(TestConfig, DATA_DIR=tmp_path / "data")
    assert app.test_client().get("/admin/feedback?token=").status_code == 404


def test_admin_page_lists_ratings(app):
    c = app.test_client()
    for stars, comment in [(5, "Love it"), (3, "<b>bold</b>")]:
        c.post("/api/v1/feedback", json={"stars": stars, "comment": comment})
    r = c.get("/admin/feedback?token=secret-token")
    html = r.get_data(as_text=True)
    assert r.status_code == 200 and r.headers["Cache-Control"] == "no-store" and "noindex" in r.headers["X-Robots-Tag"]
    assert "4.0 out of 5 from 2 ratings" in html and "Love it" in html
    assert "&lt;b&gt;bold&lt;/b&gt;" in html and "<b>bold</b>" not in html  # comments are escaped
    assert html.index("&lt;b&gt;") < html.index("Love it")  # newest first


def test_feedback_file_survives_upload_cleanup(app):
    app.test_client().post("/api/v1/feedback", json={"stars": 5})
    app.extensions["gridglass_store"].purge_expired()
    assert len(saved(app)) == 1


def test_privacy_policy_mentions_ratings(app):
    html = app.test_client().get("/privacy").get_data(as_text=True)
    assert "Ratings and feedback" in html


def test_rating_script_is_in_the_offline_shell():
    from pathlib import Path
    sw = (Path(__file__).resolve().parent.parent / "gridglass/static/sw.js").read_text()
    assert "/static/js/rate.js" in sw
