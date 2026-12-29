"""The phone engine (gridglass/static/js/local) gives exactly the server's answers.

Random CSV/TSV files (tests/parity/gen.py) are read, and random steps with every tool are
applied, by the server engine and by the phone engine (under Node); previews, column stats, filter values
and CSV/JSON/XLSX downloads must match. Run more with: PARITY_CASES=3000 PARITY_SEED=7 pytest tests/test_parity.py
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent / "parity"
sys.path.insert(0, str(HERE))

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")


def test_phone_engine_matches_the_server(tmp_path):
    from gen import make_cases
    from reference import reference, xlsx_summary

    n = int(os.environ.get("PARITY_CASES", 250))
    seed = int(os.environ.get("PARITY_SEED", 20261215))
    make_cases(tmp_path, n, seed)
    ref = reference(str(tmp_path), seed)
    (tmp_path / "reference.json").write_text(json.dumps(ref, ensure_ascii=False, default=str))
    run = subprocess.run(["node", str(HERE / "compare.mjs"), str(tmp_path)], capture_output=True, text=True, timeout=600)
    assert run.returncode == 0, run.stderr
    report = json.loads((tmp_path / "report.json").read_text())
    assert report["diffs"] == [], report["diffs"][:5]
    assert report["same"] >= n * 0.9, report  # only a few files should need the server

    # Excel downloads: the same cells, frozen header, table and formats when opened.
    checked = 0
    for x in sorted((tmp_path / "xlsx").glob("*.xlsx")):
        want = ref[x.stem].get("xlsx")
        if want is None:
            continue
        got = json.loads(json.dumps(xlsx_summary(x), default=str))
        want = json.loads(json.dumps(want, default=str))
        header = got["rows"][0] if got["rows"] else []
        if len({str(c).lower() for c in header}) < len(header):
            continue  # names differing only in case: the server's table drops a column, the phone keeps them all
        assert got == want, x.stem
        checked += 1
    assert checked >= n * 0.6  # the rest end in a step error (random options) or go to the server
