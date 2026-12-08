# ROADSHOW — Competition Day Demo & Judge Control Folder

**Folder Location:** `COMPETITION_DEMO/` (inside your VS Code workspace)  
**Target Event:** IIT Bombay I-HACK Maruti Suzuki Ideathon Finals  
**Verified Release Commit:** `f2e220f` (`main`)

---

## 1. 1-Click Launch on Competition Day (Inside VS Code)

### Method A — Directly From VS Code (Recommended)
1. Open `ROADSHOW--main` in **VS Code**.
2. Press **`Ctrl + Shift + P`** -> type **`Tasks: Run Task`** -> select:
   **`ROADSHOW: Host Full Stack (CV Worker + Web Server + Fast Public URL)`**
3. Three dedicated VS Code terminal tabs launch automatically:
   - **CV Worker (`:8000`):** `YOLOv8n + ByteTrack + RDD2022 + 4-stage Collision Verifier`
   - **Web + API + SQLite Server (`:3000`):** Pre-built React frontend, Auth/RBAC, SQLite WAL, & Gemini AI Studio
   - **Cloudflare Fast Public Tunnel:** Prints a fast HTTPS public URL (`https://*.trycloudflare.com`) right in the terminal (uploads in ~19s vs 6–7 min on Dev Tunnels!)
4. Open **`http://127.0.0.1:3000`** on your presentation laptop *(7.2s uploads!)* or share the printed `https://*.trycloudflare.com` link with judges.

### Method B — 1-Click Windows Script (Inside This Folder)
- **Start Full Demo + Public Tunnel:** Double-click [`LAUNCH_DEMO.bat`](LAUNCH_DEMO.bat) (or run `.\COMPETITION_DEMO\LAUNCH_DEMO.bat` in VS Code Terminal).
- **Open Visual Judge Control Card:** Open [`LIVE_DEMO_PANEL.html`](LIVE_DEMO_PANEL.html) in your browser (`Start-Process COMPETITION_DEMO\LIVE_DEMO_PANEL.html`) to see live green health pings and click into any page of ROADSHOW.
- **Stop Cleanly After Demo:** Double-click [`STOP_DEMO.bat`](STOP_DEMO.bat).

*(Before presenting: right-click OneDrive in Windows system tray -> **Pause syncing -> 2 hours** so OneDrive never locks database/video files during live inference.)*

---

## 2. Everything Live Inside the Final ROADSHOW Site (`http://127.0.0.1:3000`)

| Feature / Phase | Live Site Route | What It Demonstrates to Judges |
|---|---|---|
| **Landing & Auth** | `/` · `/login` · `/register` · `/demo` | Branded ROADSHOW portal, Local Auth + Multi-Org 6-role RBAC + isolated Demo Mode |
| **Executive Dashboard** | `/` *(signed in)* | Workspace KPIs, risk summary, recent detections, quick navigation |
| **Video Upload & Real-Time CV Pipeline** | `/upload` | Drag-drop MP4/MOV/WebM/AVI upload (`<=250 MB` default), FFmpeg validation, batched `YOLOv8n + ByteTrack`, real-time FPS & ETA bar |
| **Video Library & Replay** | `/videos` · `/history` · `/video-analysis` | Synchronized H.264 annotated MP4 replay with bounding boxes, trajectories & evidence screenshots |
| **4-Stage Collision Verification & Conflict Events** | `/events` · `/timeline` · `/fingerprints` | Separates true collision/near-miss candidates from harmless bounding-box overlaps using TTC, PET, closing speed & camera-motion compensation |
| **Phase 2: Road Damage & Pothole Inspection** | `/road-damage` | Dedicated `RDD2022 YOLOv8n` defect detection (`D00`, `D10`, `D20`, `D40`), road-region gating, frame quality audit & severity scoring |
| **Phase 3: Traffic Intelligence & Behaviour** | `/traffic-intelligence` | Multi-class road-user counts, directional flow, congestion density timeline, sudden braking & abrupt maneuvers |
| **Phase 4: Road Risk Intelligence & Risk Map** | `/risk-intelligence` · `/risk-map` · `/locations` · `/cameras` | Traceable multi-source risk assessment (with honest insufficient-data guardrails) & interactive Leaflet GIS corridor/junction map |
| **Phase 5: Gemini AI Consultant & Junction Simulator** | `/improvement-lab` · `/digital-twin` · `/recommendations` · `/analytics` | Grounded Gemini AI safety Q&A (`gemini-3.5-flash-lite` + `gemini-3.6-flash` failover) + IRC intervention & digital-twin simulation |
| **Phase 6: Command Centre & Authority Workflow** | `/command-centre` · `/incidents` · `/inspections` · `/maintenance` · `/organisation` | Full incident triage, inspector assignment, before/after corrective maintenance proof, SLA alerts & multi-org isolation |
| **Phase 7: Audit Reports & System Health** | `/reports` · `/system-health` · `/settings` · `/users` | One-click CSV/JSON/PDF report exports, SQLite WAL backup/verify/restore (`VACUUM INTO`), and Quick Tunnel control |

---

## 3. Ready-to-Use Demo Footage (`../test_assets/`)

Fast, reliable clips verified on this laptop for live judge demonstrations:
1. **`../test_assets/vehicles_6s.mp4`** (`3840x2160`, `8.37 MB`, 6s) — Measured in **`24.77s`** direct / **`35.47s`** full E2E uncached (`516` detections, `7` tracks, `2` verified conflicts; **`7.44s`** on repeat via SHA-256 cache!).
2. **`../test_assets/intersection.mp4`** — Intersection multi-vehicle traffic clip.
3. **`../test_assets/ped_sample.mp4`** — Vulnerable road user (pedestrian + vehicle) clip.
4. **`../test_assets/public_real/`** — Real dashcam/CCTV road clips (`pub_09`..`pub_25`, including rear-end collision & crosswalk scenes).

---

## 4. Verified Engineering Numbers & Quality Checks
- **Node Unit & Security Tests:** `58 / 58` passed (`0` failed, `0` skipped)
- **Python CV Unit Tests:** `15 / 15` passed (`test_cv_worker` + `test_phase2_phase3`)
- **TypeScript & Build:** `tsc --noEmit` (`0` errors) + `vite build` (`dist/` production bundle)
- **Pipeline Speedups (`vehicles_6s.mp4` Before -> After):**
  - Baseline CV pipeline: `41.23s` (`3.64 overall FPS`)
  - Optimized CV pipeline (`f2e220f`): **`24.77s`** (`6.06 overall FPS`, `9.48 FPS` fast-scan) with identical **`516` detections, `7` tracks, `2` conflicts, `30` road-damage frames** — plus zero-copy local handoff (`/analyze-local`), single-pass RDD2022, threaded frame decoder, single-step H.264 FFmpeg pipe, and SHA-256 + config result cache.
