# ROADSHADOW 2.0 — Demonstration Readiness Report

**Report Date**: 2026-12-06  
**Target Event**: IIT Bombay I-Hack Ideathon Final (12 December 2026)  
**Overall Readiness Verdict**: **CONDITIONAL GO**

---

## 1. Go / No-Go Assessment

ROADSHADOW 2.0 is **CONDITIONAL GO** for live demonstration on the target local laptop environment.

### Why It Passes (`GO` Pillars)
- **End-to-End Local-First Pipeline Proven Live**: Both Python CV worker (`yolov8n.pt` + ByteTrack on CPU) and Express + SQLite WAL backend ran cleanly together, processing live `.mp4`, `.webm`, and `.avi` footage into annotated MP4s, conflict events, incident screenshots, AI summaries, and exportable reports without paid cloud storage.
- **Auth & Upload Stability Fixed**: Eliminated the `"Authentication required. Sign in with your account or enter Demo Mode."` split-brain failure caused by stale local tokens shadowing Firebase sessions and added automatic 401 token-refresh recovery (`src/lib/apiClient.ts`, `src/context/RoadshadowContext.tsx`, `server.ts`).
- **Multi-Viewport UI Verified**: Zero horizontal overflow verified across `1440x900`, `1366x768`, `768x1024`, and `390x844`, and `/upload` Demo sample clip upload completed end-to-end in `19.36s` with zero HTTP `4xx`/`5xx` errors.
- **Zero-Failure Automated Regression Suite**: `eslint firestore.rules` (0 errors), `tsc --noEmit` (0 errors), `npm test` (**52 / 52 pass**), `vite build` (pass), and `cv_worker` unit tests (**6 / 6 pass**).

### Conditions / Caveats (`CONDITIONAL` Items)
1. **Both Services Must Be Running**: Start `cv_worker` (`uvicorn main:app --host 127.0.0.1 --port 8000`) AND the Express server (`npm.cmd run dev` on port `3000`) before presenting.
2. **Optional Cloud APIs Off Unless Configured**: In the current environment `GEMINI_API_KEY` is unset (`geminiConfigured: false`) and `BACKUP_ENABLED=false`. Local CV, SQLite, local backups, and deterministic AI summary work offline; optional Gemini narrative enrichment requires adding a valid key in `.env`.
3. **Uncalibrated / Moving Dashcam Framing**: Judges should be briefed accurately that metric speed/TTC requires 4-point planar homography calibration; uncalibrated or moving-dashcam videos explicitly disclose `uncalibrated_pixel` estimation mode rather than fabricated ground-truth meter accuracy.

---

## 2. IIT Bombay I-Hack Final Demonstration Checklist (12 Dec 2026)

- [ ] **Pre-Flight Services**: Verify Python CV worker (`http://127.0.0.1:8000/health` -> `yolov8n.pt`, `bytetrack.yaml`) and Node API (`http://127.0.0.1:3000/api/health`) return `status: "ok"`.
- [ ] **Auth Cleanliness**: Confirm either fresh Demo Mode (`Launch Demonstration Mode`) OR verified Local SQLite / Google Sign-In works cleanly before opening the stage tab; confirm `ROADSHADOW_DATA` backups show green SHA-256 status on `/system-health`.
- [ ] **Live Upload Flow**: Open `/upload`, verify CV Worker green status banner, run a pre-tested stationary junction clip (`Fast` or `Balanced` mode) or `Attach Demo Sample Clip (.mp4)` so live inference finishes in under 20s on CPU.
- [ ] **Walkthrough Highlights**: Show `/video-analysis/:id` (annotated bounding boxes + ByteTrack trails + 8-section AI Video Intelligence Summary), `/events` (Evidence Frame Viewer + human review verification workflow), `/reports` (PDF/CSV/JSON export), and `/system-health` (SQLite WAL `FK: ON`, local backup & disk reconciliation `100%`).
- [ ] **Offline Fallback Plan**: Keep a pre-processed stationary intersection analysis loaded in SQLite workspace + local `ROADSHADOW_DATA` backup ready in case venue Wi-Fi drops (all local routes operate 100% offline).
