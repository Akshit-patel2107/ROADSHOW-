# ROADSHOW 2.0 — Production Deployment Guide (Railway + Quick Tunnel)

ROADSHOW 2.0 combines a **Node.js/Express + SQLite** backend/frontend ([Dockerfile](Dockerfile)) with a **Python YOLOv8 + ByteTrack** vision worker ([cv_worker/Dockerfile](cv_worker/Dockerfile)).

---

## Option A — Permanent 24/7 Cloud Hosting on Railway (Recommended)

Deploy **two services** inside one Railway project from `Akshit-patel2107/ROADSHOW-`:

### 1. Deploy the Python CV Worker (`cv-worker`)
1. Click **New Project -> Deploy from GitHub Repo** -> select `ROADSHOW-`.
2. Open **Settings -> Root Directory** and set `/cv_worker`.
3. Railway automatically builds `cv_worker/Dockerfile` (`python:3.10-slim` + OpenCV + Ultralytics `yolov8n.pt` + FFmpeg) and checks `/health`.
4. Ensure memory allocation has **2 GB+ RAM** (under Settings / plan quota) so YOLOv8 + video decoding runs smoothly.
5. Copy its internal domain (e.g. `http://cv-worker.railway.internal:8000` or its public `https://...up.railway.app` URL).

### 2. Deploy the Main Web App (`roadshow-web`)
1. Inside the same Railway project, click **+ New -> GitHub Repo** -> select `ROADSHOW-` again (leave **Root Directory** as `/`).
2. Add a **Persistent Volume** mounted at `/data` (this preserves SQLite DB, uploaded videos, and annotated outputs across redeploys).
3. Add Environment Variables:
   - `NODE_ENV=production`
   - `ROADSHADOW_DATA_DIR=/data`
   - `CV_SERVICE_URL=http://<your-cv-worker-service-internal-host>:8000`
   - `MAX_UPLOAD_MB=250`
   - `GEMINI_API_KEY=<optional_gemini_key>`
4. Generate a Public Domain under **Settings -> Networking**.
5. If using Google Sign-In / Firebase Auth, add the Railway domain in **Firebase Console -> Authentication -> Settings -> Authorized domains**.

---

## Option B — Temporary Public Live Link from This Machine (Cloudflare Quick Tunnel)

If `cloudflared` is installed (`winget install --id Cloudflare.cloudflared`):
1. Ensure Python `cv_worker` (`:8000`) and `npm run dev` (`:3000`) are running.
2. Start a Quick Tunnel:
   `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3000`
3. Share the generated `https://*.trycloudflare.com` URL while your laptop remains online.
