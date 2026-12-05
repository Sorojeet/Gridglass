# Deploying Gridglass

Gridglass ships as one Docker image: Flask + gunicorn, non-root, with a health check at `/healthz`. Any host that runs a Dockerfile works. Below are the two easiest options.

## 1. Put the code on GitHub

```bash
cd gridglass
git init && git add . && git commit -m "Gridglass 1.0"
git branch -M main
git remote add origin https://github.com/<you>/gridglass.git
git push -u origin main
```

The CI workflow starts on this first push. It runs:
- the unit tests
- the browser tests
- a build of the Docker image, with the browser suite run against the real container

Wait for the green tick before deploying.

## 2a. Render (recommended)

1. Sign in at render.com with GitHub.
2. Click **New → Blueprint** and pick the `gridglass` repo. Render reads `render.yaml`, which sets the Docker runtime, the Singapore region (closest to India), the health check and the environment variables.
3. Click **Apply**. The first build takes about 3–5 minutes. You'll get a URL like `https://gridglass.onrender.com`.
4. Optional: add a custom domain under **Settings → Custom Domains**. Render handles the HTTPS certificate.

Plans:
- **Free** works but sleeps after 15 idle minutes; the first visit afterwards takes ~30 s.
- **Starter** stays awake.

**Memory and the 100 MB limit.** A 100 MB CSV with remove duplicates needs about 600 MB of memory, and a large .xlsx needs more, because spreadsheets are decompressed while they're read.
- On 512 MB plans (Free, Starter), set `MAX_UPLOAD_MB=40` and `WEB_CONCURRENCY=1`.
- For the full 100 MB, use an instance with 2 GB or more (Standard) and `WEB_CONCURRENCY=1`.
- With 4 GB, `WEB_CONCURRENCY=2` is fine.

### Your own domain and ads

1. **Domain:** in Render, open **Settings → Custom Domains** and add both `gridglass.in` and `www.gridglass.in`, then add the DNS records Render shows.
2. **Main address:** set `CANONICAL_HOST=gridglass.in`. Then:
   - `www.gridglass.in` and the onrender.com address redirect (301) to it, keeping the path.
   - The sitemap, canonical tags and robots.txt use it.
   - `/healthz` and uploads are never redirected.
3. **Search Console:** add `https://gridglass.in/sitemap.xml` under Sitemaps.
4. **AdSense:** set `ADSENSE_CLIENT=ca-pub-…`. That turns on:
   - `/ads.txt`
   - the account meta tag on every page
   - Google's auto-ads script on the information pages only: `/tools`, `/guides`, `/about`, `/contact`, `/privacy` and `/terms`.

   The app (`/`) never loads an ad script, so ad code can't read people's files. In AdSense, turn on **Privacy & messaging → European regulations** so visitors from the EEA, UK and Switzerland see Google's consent message.

## 2b. Railway

1. Go to railway.com, then **New Project → Deploy from GitHub repo → gridglass**.
2. Railway detects `railway.json` and builds the Dockerfile.
3. Go to **Settings → Networking → Generate Domain**.
4. Add the variable `TRUST_PROXY=1`. The Dockerfile already sets it, but it doesn't hurt.

## 3. Check the live site

```bash
curl https://<your-url>/healthz      # {"status":"ok", ...}
E2E_BASE_URL=https://<your-url> pytest -m e2e -k "home or remove_duplicates or convert"
```

The second command runs the real browser tests against your live site. Keep it to a few tests (`-k`), so you stay under the upload rate limit.

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `MAX_UPLOAD_MB` | 100 | Largest file a user can upload (needs about 6× that in memory; see above) |
| `FILE_RETENTION_MINUTES` | 60 | When uploads are deleted |
| `TRUST_PROXY` | 1 in Docker | Number of proxies in front of the app (Render/Railway: 1). Needed for correct client IPs and HTTPS. |
| `WEB_CONCURRENCY` | 2 | gunicorn worker processes. Use 1 on 512 MB plans. |
| `POLARS_MAX_THREADS` | 2 | CPU threads per worker for data work |
| `RATE_LIMIT_UPLOADS` | `10 per minute; 60 per hour` | Per visitor IP |
| `RATE_LIMIT_EXPORTS` | `30 per minute; 300 per hour` | Per visitor IP |
| `RATE_LIMIT_API` | `600 per minute` | Everything else under `/api` |
| `RATELIMIT_STORAGE_URI` | `memory://` | Use `redis://…` when running several instances |
| `DATA_DIR` | `/tmp/gridglass` in Docker | Where uploads live while they're being worked on |
| `LOG_LEVEL` | info | gunicorn log level |
| `CANONICAL_HOST` | (none) | Main address, e.g. `gridglass.in`; www and *.onrender.com redirect to it |
| `ADSENSE_CLIENT` | (none) | `ca-pub-…`; enables ads.txt and ads on information pages only |
| `ANDROID_CERT_SHA256` | (none) | SHA-256 fingerprints of the Play app's signing keys, comma-separated; enables `/.well-known/assetlinks.json` (see `android/README.md`) |
| `FEEDBACK_WEBHOOK_URL` | (none) | Where to send a copy of each rating (see "Ratings" below); without it ratings are lost on each deploy |
| `ADMIN_TOKEN` | (none) | Long random text; read ratings at `/admin/feedback?token=…` (404 when unset) |
| `ANDROID_PACKAGE` | `com.gridglass.app` | The Play app's package name |
| `GUNICORN_TIMEOUT` | 300 | Seconds a request may take (big uploads on slow connections) |

## Ratings

People can rate Gridglass (1–5 stars and a comment) from **Rate Gridglass** on the home screen, and are asked
once after their second download. Ratings are saved on the server, but a Render deploy wipes its disk, so send
a copy to a Google Sheet:

1. Create a Google Sheet. Put `at, stars, comment, source, screen, version` in row 1.
2. **Extensions → Apps Script**, replace the code with:

   ```js
   function doPost(e) {
     const r = JSON.parse(e.postData.contents);
     SpreadsheetApp.getActiveSpreadsheet().getSheets()[0]
       .appendRow([r.at, r.stars, r.comment, r.source, r.screen, r.version]);
     return ContentService.createTextOutput('ok');
   }
   ```

3. **Deploy → New deployment → Web app**: execute as *Me*, access *Anyone*. Copy the web app URL.
4. On Render, set `FEEDBACK_WEBHOOK_URL` to that URL.

`/admin/feedback?token=<ADMIN_TOKEN>` shows the ratings received since the server last started.

## Notes

- **Storage.** Uploads live for an hour at most, so the container's own disk is enough. A redeploy only loses files that are being worked on at that moment.
- **Several instances.** If you run more than one instance, they need a shared `DATA_DIR`, such as a mounted volume. Without one, a user's next request can land on a server that doesn't have their file. You also need `RATELIMIT_STORAGE_URI` pointing at Redis, so limits are shared.
- **Privacy.**
  - Upload ids are removed from access logs.
  - The API is never cached.
  - Exports are deleted as soon as they're sent.
  - Users can delete their file straight away with Start over.
- **Updates.** Push to `main`. CI tests it, and Render or Railway redeploy automatically.
