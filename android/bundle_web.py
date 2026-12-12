"""Pack the website's app screen into the Android app (android/app/src/main/assets/web).

    python android/bundle_web.py

Renders the app page (/) exactly as the server would, without ads, and copies gridglass/static next to it.
The Android app serves these from inside itself at https://gridglass.in/, so it opens instantly and works
without a connection; the tools still call https://gridglass.in/api/. CI runs this before every build.
"""
from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "android/app/src/main/assets/web"
SKIP = {"sw.js"}  # the app has no service worker: everything is already on the phone


def main() -> int:
    sys.path.insert(0, str(ROOT))
    from gridglass import __version__, create_app
    from gridglass.config import Config

    with tempfile.TemporaryDirectory() as data:
        app = create_app(Config, DATA_DIR=Path(data), ADSENSE_CLIENT="", CANONICAL_HOST="", TESTING=True)
        resp = app.test_client().get("/", base_url="https://gridglass.in")
        if resp.status_code != 200:
            print(f"Rendering the app page failed: HTTP {resp.status_code}", file=sys.stderr)
            return 1
        html = resp.get_data(as_text=True)

    if 'id="boot"' in html or "adsbygoogle" in html:
        print("The packed page must not have the web loading screen or ads.", file=sys.stderr)
        return 1
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "gridglass/static", OUT / "static", ignore=lambda d, names: [n for n in names if n in SKIP])
    (OUT / "index.html").write_text(html, encoding="utf-8")
    (OUT / "VERSION").write_text(__version__ + "\n", encoding="utf-8")
    files = sum(1 for p in OUT.rglob("*") if p.is_file())
    print(f"Packed Gridglass {__version__} into {OUT} ({files} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
