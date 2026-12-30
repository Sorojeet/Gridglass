# Gridglass for Android (Google Play)

A Kotlin app (package `com.gridglass.app`) that shows Gridglass in its own screen. The app's screen is
the website's own page (HTML, CSS, JavaScript), **packed inside the app**, so it opens instantly and
never waits for the server to wake up. The tools still run on the server (`https://gridglass.in/api/`).

How it fits together:

- `bundle_web.py` renders the app page and copies `gridglass/static` into `app/src/main/assets/web`
  (not committed; CI runs it before every build).
- `MainActivity.kt` serves that copy at `https://gridglass.in/` from inside the app (`Routes.kt` decides
  what comes from the app, what from the server, and what opens in the browser: guides, privacy and other
  website pages open in a browser tab, so the app shows no ads).
- `NativeBridge.kt` is `window.GGNative` in the page (`gridglass/static/js/native.js` is the other side):
  saving to Downloads/Gridglass, the share sheet, files shared *to* Gridglass, the theme for the status
  bar, and Google Play's rating card.
- Android's splash screen stays until the page says its first screen is drawn.
- **Tools on the phone (2.1–2.3):** CSV/TSV and .xlsx files are read and processed on the phone by a
  JavaScript copy of the server's engine (`gridglass/static/js/local/`): reading (separator, header row,
  types; workbooks in `xlsxread.js`, cell by cell as fastexcel reads them), every tool (`steps.js`, with
  `edit.js` and `reshape.js`), Check data (`health.js`), previews, column stats, filter values and
  CSV/JSON/XLSX downloads. It runs in a background worker (`worker.js` around `host.js`) so big files never
  freeze the screen, or in the page if a worker can't start. It answers the same requests with the same
  answers as `gridglass/api.py` (`local/shim.js`), so the screens are unchanged. Merge and Stack use the other
  file on the phone too. Whatever the phone can't be sure to match the server on moves the file to the
  server once, with its sheet, header row and steps, and the app keeps using the same id for it: PDF,
  splitting downloads, .xls and JSON files, files over 25 MB (workbooks over 10 MB), reading dates from text
  (Change type), and rounding that lands exactly on half a cent (a pivot total or average, % of total), where
  only the server's own sum can say which way it goes. Files on the phone are kept in IndexedDB and expire
  after the same hour as uploads. The engine is checked against the server, on the versions production runs
  (`requirements.txt`), on thousands of generated files and steps (`tests/test_parity.py`; more with
  `PARITY_CASES=3000`), and the whole browser suite runs with `GG_ENGINE=local`.

The launcher entry is still called `LauncherActivity`, as in the earlier web-wrapper versions (1.0.x),
so home-screen icons keep working after the update.

## Building

GitHub Actions -> **Android app** -> **Run workflow**. It packs the screens, runs the Kotlin tests, builds a
signed `.aab` and attaches it to the run. Each run's number is the version code, so every build can be
uploaded. Bump `versionName` in `app/build.gradle` for each release.

Locally (needs the Android SDK and Python):

    pip install -e .
    python android/bundle_web.py
    cd android && ./gradlew testReleaseUnitTest bundleRelease

It needs two repository secrets (Settings -> Secrets and variables -> Actions):

| Secret | What |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the upload keystore (`.jks`), base64-encoded |
| `ANDROID_KEYSTORE_PASSWORD` | its password (the key uses the same password; alias `upload`) |

Keep a copy of the keystore and password somewhere safe. With Play App Signing (the default) Google
holds the real signing key; if the upload key is lost, ask Play Console support to reset it.

## When the website changes

Website changes reach the app's screens only with a new app release (the screens are packed inside
it). The API stays at `/api/v1`, so older app versions keep working with a newer server.
