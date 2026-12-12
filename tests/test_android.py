"""The Play Store app: Digital Asset Links and the Android project's settings."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from gridglass import create_app
from gridglass.config import TestConfig

FP = ":".join(["AB"] * 32)
FP2 = ":".join(["0f"] * 32)
ANDROID = Path(__file__).resolve().parent.parent / "android"


def make(tmp_path, **kw):
    return create_app(TestConfig, DATA_DIR=tmp_path / "data", **kw).test_client()


def test_no_assetlinks_until_configured(tmp_path):
    r = make(tmp_path).get("/.well-known/assetlinks.json")
    assert r.status_code == 404 and r.is_json


def test_assetlinks(tmp_path):
    r = make(tmp_path, ANDROID_CERT_SHA256=f"{FP}, {FP2}").get("/.well-known/assetlinks.json")
    assert r.status_code == 200 and r.mimetype == "application/json"
    assert r.get_json() == [{
        "relation": ["delegate_permission/common.handle_all_urls"],
        "target": {"namespace": "android_app", "package_name": "com.gridglass.app",
                   "sha256_cert_fingerprints": [FP, FP2.upper()]},
    }]


def test_assetlinks_is_not_redirected_on_the_main_address(tmp_path):
    r = make(tmp_path, ANDROID_CERT_SHA256=FP, CANONICAL_HOST="gridglass.in").get(
        "/.well-known/assetlinks.json", base_url="https://gridglass.in")
    assert r.status_code == 200


@pytest.mark.parametrize("bad", ["AB:CD", "SHA256:" + FP, FP + ":AB", FP.replace("AB", "XY", 1)])
def test_bad_fingerprint_is_refused(tmp_path, bad):
    with pytest.raises(ValueError, match="ANDROID_CERT_SHA256"):
        make(tmp_path, ANDROID_CERT_SHA256=bad)


def test_bad_package_is_refused(tmp_path):
    with pytest.raises(ValueError, match="ANDROID_PACKAGE"):
        make(tmp_path, ANDROID_CERT_SHA256=FP, ANDROID_PACKAGE="gridglass")


def test_android_project_matches_the_site():
    """The native app (android/) shows the site's own page; its settings must agree with the site."""
    gradle = (ANDROID / "app/build.gradle").read_text()
    assert f"applicationId '{TestConfig.ANDROID_PACKAGE}'" in gradle
    web = json.loads((Path(__file__).resolve().parent.parent / "gridglass/static/manifest.webmanifest").read_text())
    light = (ANDROID / "app/src/main/res/values/colors.xml").read_text()
    night = (ANDROID / "app/src/main/res/values-night/colors.xml").read_text()
    assert web["background_color"].upper() in light.upper() and "#070B12" in night  # the site's --ground colours
    manifest = (ANDROID / "app/src/main/AndroidManifest.xml").read_text()
    assert 'android:mimeType=".' not in manifest  # Android only understands MIME types in share filters
    for t in web["share_target"]["params"]["files"][0]["accept"]:
        if "/" in t:
            assert f'android:mimeType="{t}"' in manifest, t
    # The old launcher name stays, so home-screen icons from the web-wrapper versions keep working.
    assert 'android:name=".LauncherActivity"' in manifest and "category.LAUNCHER" in manifest
    kotlin = (ANDROID / "app/src/main/java/com/gridglass/app/Routes.kt").read_text()
    assert 'const val HOST = "gridglass.in"' in kotlin


def test_packed_app_page(tmp_path):
    """android/bundle_web.py packs the page without ads or the web loading screen, and every script it uses."""
    import importlib.util
    import shutil

    spec = importlib.util.spec_from_file_location("bundle_web", ANDROID / "bundle_web.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.OUT = tmp_path / "web"
    assert mod.main() == 0
    html = (mod.OUT / "index.html").read_text()
    assert 'id="boot"' not in html and "adsbygoogle" not in html and "google-adsense-account" not in html
    assert (mod.OUT / "static/js/native.js").exists() and not (mod.OUT / "static/sw.js").exists()
    import re
    for ref in re.findall(r'(?:src|href)="(/static/[^"?]+)', html):
        assert (mod.OUT / ref.lstrip("/")).exists(), ref
    js = (mod.OUT / "static/js/app.js").read_text()
    for name in re.findall(r"from '\./([\w-]+\.js)'", js):
        assert (mod.OUT / "static/js" / name).exists(), name
    shutil.rmtree(mod.OUT)


def test_loading_screen_only_for_the_android_app(tmp_path):
    c = make(tmp_path)
    assert 'id="boot"' in c.get("/?source=android").get_data(as_text=True)
    assert 'id="boot"' in c.get("/", headers={"Referer": "android-app://com.gridglass.app/"}).get_data(as_text=True)
    assert 'id="boot"' not in c.get("/").get_data(as_text=True)
    assert 'id="boot"' not in c.get("/", headers={"Referer": "android-app://com.other.app/"}).get_data(as_text=True)
