# ROADSHADOW 2.0 — Phase 13 Cloud, Hybrid Architecture & AI Model Audit Report

**Audit Date**: 2026-12-06  
**Project Root**: `ROADSHOW--main`  
**Audit Method**: Source code inspection + live local Python CV & Express verification + mocked external cloud HTTP/API failure injection + real multi-viewport browser verification.  
**Honesty Policy**: Every status below strictly distinguishes **live-verified local execution**, **mocked external service tests**, **unconfigured external APIs**, and **unimplemented cloud features**. No paid cloud services or missing features are claimed as live.

---

## 1. Real Implemented Architecture Discovery

ROADSHADOW 2.0 is implemented as a **local-first hybrid architecture** where video decoding, storage, SQLite WAL persistence, YOLOv8n + ByteTrack computer vision, TTC/PET conflict calculation, and report generation run locally without mandatory paid cloud dependencies, while Firebase Auth, Gemini AI, S3-compatible backups, and Cloudflare Tunnels are optional external integrations.

```text
+-----------------------------------------------------------------------------+
| React 19 + Vite Frontend (src/pages/*, src/context/RoadshadowContext.tsx)   |
| - Auth headers via src/lib/apiClient.ts (Firebase ID token -> Local rs_loc) |
| - Demo Mode headers: X-Roadshadow-Demo-Mode: true + X-Roadshadow-Demo-Role  |
+--------------------------------------+--------------------------------------+
                                       | HTTP/REST + XHR Upload + Media Token
                                       v
+-----------------------------------------------------------------------------+
| Express API Server (server.ts + src/server/workspaceRoutes.ts)              |
| - Sequential Local Queue (maxConcurrent: 1 in memory + SQLite persistence)  |
| - Multer staging -> ffmpeg/ffprobe validation -> ROADSHADOW_DATA/videos/*   |
| - SQLite WAL (ROADSHADOW_DATA/database/roadshadow.db, PRAGMA foreign_keys)  |
| - Auth Verifier: local scrypt sessions + Google RS256 public cert JWT check |
+----------+------------------------------+-----------------------+-----------+
           | Local HTTP (127.0.0.1:8000)  | Optional HTTPS        | Optional
           v                              v                       v
+------------------------+   +-------------------------+   +------------------+
| Python FastAPI CV      |   | Google Gemini AI        |   | S3-Compatible    |
| Worker (cv_worker/)    |   | (@google/genai)         |   | Backup Provider  |
| - yolov8n.pt (CPU)     |   | - Off when key missing  |   | (SigV4 + SHA256) |
| - bytetrack.yaml       |   | - Post-CV summary OR    |   | - Off by default |
| - conflict_analyzer.py |   |   fallback keyframes    |   | BACKUP_ENABLED=  |
| - OpenCV annotated MP4 |   |   (429/timeout/JSON)    |   |   false          |
+------------------------+   +-------------------------+   +------------------+
```

### Component Breakdown
- **Frontend (`src/`)**: React 19 SPA handling Demo Mode, Local SQLite Auth, Firebase Auth, upload UI (`src/pages/UploadVideoPage.tsx`), analytics, conflict viewer, and client/server PDF/CSV/JSON reports.
- **Express Backend (`server.ts`, `src/server/`)**: Manages `ROADSHADOW_DATA/` storage (`LocalFilesystemStorageProvider`), SQLite WAL database (`SqliteDatabaseService`), single-concurrency local processing queue (`drainProcessingQueue`), ffmpeg media transcoding/screenshots, Firebase JWT verification, optional S3 backups (`BackupManager` + `S3CompatibleBackupProvider`), and optional `cloudflared` tunnel (`TunnelManager`).
- **Python CV Worker (`cv_worker/`)**: FastAPI (`main.py`) running local `yolov8n.pt` + ByteTrack (`bytetrack.yaml`), planar ground-plane homography validation (`calibration.py`), trajectory smoothing, TTC/PET near-miss & unusual activity detection (`conflict_analyzer.py`), and annotated MP4 generation.
- **External Cloud Services**:
  - **Firebase Authentication (`firebase`, Google X.509 certs)**: Used optionally for Google Sign-In & Firebase Email Auth; backend verifies RS256 JWTs against `googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`.
  - **Google Gemini AI (`@google/genai`)**: Optional narrative explanation & keyframe video analysis (`GEMINI_API_KEY` not configured in local `.env` -> `geminiConfigured: false` in `/api/health`).
  - **S3-Compatible Object Storage (`S3CompatibleBackupProvider`)**: Real AWS SigV4 HTTP client implemented for atomic SQLite snapshot + manifest backup upload/HEAD SHA-256 verification/restore; disabled by default (`BACKUP_ENABLED=false`).
  - **Dedicated Cloud GPU Worker / Cloud Job Queue**: **`NOT IMPLEMENTED`** locally unless `CV_SERVICE_URL` is pointed at an operator-hosted remote instance.

---

## 2. Integration Status Matrix

| Subsystem / Feature | Audit Status | Evidence & Notes |
| --- | --- | --- |
| Local YOLOv8n + ByteTrack CV Processing | **VERIFIED WORKING** | Real `yolov8n.pt` (`cpu`) + `bytetrack.yaml` ran live via `/health` and processed `.mp4`, `.webm`, `.avi`, and Demo clips into annotated MP4s. |
| Local Filesystem Storage & SQLite WAL | **VERIFIED WORKING** | `LocalFilesystemStorageProvider` + `SqliteDatabaseService` (`WAL` mode, `foreign_keys = ON`, atomic `VACUUM INTO`, traversal checks). |
| Auth Propagation & Upload/Saving 401 Fix | **FIXED AND VERIFIED** | Fixed stale `rs_loc_...` token shadowing Firebase (`apiClient.ts`, `RoadshadowContext.tsx`), added 401 forced refresh retry & backend `cachedCerts` fallback (`server.ts`). |
| Multi-Format Upload & Stream Validation | **VERIFIED WORKING** | Live verified `201` on MP4/WebM/AVI and `400` rejection on 0-byte & corrupt fake-MP4 streams via `ffmpeg`/`ffprobe`. |
| Tenant Isolation, RBAC & Demo Sandbox | **VERIFIED WORKING** | Verified `401` unauthenticated, `403` Demo `VIEWER` write block, `403` cross-user job access, and separate Demo dataset. |
| Stale Job Late-Overwrite Protection | **FIXED AND VERIFIED** | Added `hasNewerActiveOrCompletedJobForVideo` guard in `server.ts` preventing superseded jobs from overwriting newer SQLite/analysis records. |
| Stationary Parked-Car Jitter Filter | **FIXED AND VERIFIED** | Added track-level net displacement stationary-pair guard (`conflict_analyzer.py`) + unit test in `cv_worker/test_cv_worker.py` (6/6 pass). |
| `/upload` Hover Button Contrast (`Manage Projects`) | **FIXED AND VERIFIED** | Replaced dark `#1B3A5E` hover background with `#E4ECE0`; confirmed readable dark-on-light hover in browser QA screenshot. |
| S3 Backup Upload / Verify / Restore Logic | **VERIFIED WORKING** *(Mocked S3)* / **NOT CONFIGURED** *(Live Bucket)* | SigV4 signing, SHA-256 HEAD verification, restore download, and local-preserved cloud-500 fallback verified via `cloudHybrid.test.ts` HTTP mock server. |
| Gemini Error Handling & JSON Grounding | **VERIFIED WORKING** *(Mocked Gemini)* / **NOT CONFIGURED** *(Live API)* | `classifyGeminiApiError` (429, timeout, 401/403) & `validateAndNormalizeGeminiAnalysis` verified; `GEMINI_API_KEY` not configured locally (`geminiConfigured=false`). |
| Firebase Google Sign-In Backend Verification | **PARTIALLY WORKING** | RS256 cert verification & resilient stale-cache fallback implemented; interactive Google OAuth popup flow is `NOT TESTED` in headless browser. |
| Cloud GPU Inference Cluster / Distributed Queue | **NOT IMPLEMENTED** | Processing queue is an in-process single-worker local queue (`maxConcurrent: 1`) backed by SQLite recovery. |

---

## 3. Root Cause & Fix: `"Authentication required. Sign in with your account or enter Demo Mode."` on `/upload`

### Observed Failure Symptom
Users signed in with an account visible in the UI sidebar could reach `/upload` and start upload/processing, only for backend API requests (e.g., `/api/uploads/video` or `POST /api/workspace/videos` during the `Saving Results` stage) to fail with HTTP `401`:
`"Authentication required. Sign in with your account or enter Demo Mode."` (`server.ts` `requireAuth`).

### Verified Root Causes Fixed
1. **Token Precedence & Stale Token Leak (`src/lib/apiClient.ts` & `src/context/RoadshadowContext.tsx`)**: `resolveAuthHeaders()` previously checked `localToken = getLocalAuthToken()` **before** `auth.currentUser.getIdToken()`, and `loginWithGoogle()`, `loginWithEmail()`, and `registerWithEmail()` never cleared `setLocalAuthToken(null)`. Any stale/expired `rs_loc_...` token left in `localStorage` shadowed a live Firebase session and caused backend `requireAuth()` to return HTTP `401`.
2. **Split-Brain UI Hydration on Failed Session Sync (`src/context/RoadshadowContext.tsx`)**: When `GET /api/auth/session` returned `!sessResp.ok`, `onAuthStateChanged` still called `setCurrentUser(...)` with an unverified client-side `ANALYST` object, displaying an authenticated profile in the sidebar while backend APIs rejected requests with `401`.
3. **No 401 Token Refresh Retry & Brittle Google X.509 Cert Fetch (`src/lib/apiClient.ts`, `server.ts`)**: `roadshadowFetch` and `uploadVideoWithProgress` did not retry once with `auth.currentUser.getIdToken(true)`, and `getFirebasePublicCerts()` threw immediately on transient network timeouts even when valid prior Google certs were already cached in memory.

### Fixes Implemented
- Reordered `resolveAuthHeaders()` in `src/lib/apiClient.ts` to prefer `auth.currentUser.getIdToken()` over stale local tokens, added automatic single-retry with `getIdToken(true)` + `setLocalAuthToken(null)` on `401` in both `roadshadowFetch` and `uploadVideoWithProgress`.
- Cleared `setLocalAuthToken(null)` in `loginWithGoogle`, `loginWithEmail`, `registerWithEmail`, and Firebase `onAuthStateChanged` in `src/context/RoadshadowContext.tsx`; removed silent fake profile creation when backend `/api/auth/session` rejects twice.
- Added resilient cached Google cert fallback (`cachedCerts`) in `server.ts` `getFirebasePublicCerts()` when refresh fetches fail transiently (while keeping strict RS256 signature, `exp`, `aud`, and `iss` validation).

---

## 4. Hybrid Scenarios Audit Matrix (Scenarios 1–10)

| # | Scenario | Verification Result | Scope / Honesty Note |
| --- | --- | --- | --- |
| 1 | Local-Only Mode (CV + SQLite + Local FS, no Gemini, no S3) | **PASS** | Verified live via `live_e2e_verify.mjs` & browser E2E (`geminiConfigured=false`, `BACKUP_ENABLED=false`). |
| 2 | Local CV + Cloud Gemini Post-CV Grounded Explanation | **PASS** *(Normalized)* / **NOT TESTED** *(Live API)* | Grounded prompt rules & schema normalization verified in unit/hybrid tests; live Gemini API key not configured. |
| 3 | Gemini 429 Quota / Timeout / 401 / Malformed JSON | **PASS** *(Mocked)* | Verified retry classification & schema rejection in `cloudHybrid.test.ts`; `executeCvServiceJobAsync` catches Gemini error into `warnings[]` and preserves CV tracks/TTC/PET. |
| 4 | Local-First Upload + S3 Backup Sync + SHA-256 HEAD Verify | **PASS** *(Mocked S3)* | Verified AWS SigV4 upload, SHA-256 mismatch detection, and download restore against real local HTTP mock S3 server in `cloudHybrid.test.ts`. |
| 5 | Cloud Backup Outage (`500`) Fault Tolerance | **PASS** *(Mocked S3)* | `BackupManager.createBackup` recorded `Local Verified · Cloud Failed` and preserved valid local SQLite snapshot (`verifyBackup().valid === true`). |
| 6 | Auth Propagation, Expired Token Recovery, & 401 Prevention | **PASS** *(Code + API)* | Live verified unauthenticated `401`, post-logout `401`, and Demo `ADMINISTRATOR` upload/processing with 0 auth errors; Google popup OAuth itself `NOT TESTED` headless. |
| 7 | Tenant & Role Isolation (`User A` vs `User B` vs `Demo VIEWER`) | **PASS** | Live verified `User B` blocked (`403` on job, 0 leaked videos) and `Demo VIEWER` blocked (`403` on upload & video save). |
| 8 | Out-of-Order / Late Job Result Guard | **FIXED AND VERIFIED** | `hasNewerActiveOrCompletedJobForVideo` in `server.ts` prevents superseded jobs from overwriting newer SQLite results. |
| 9 | Multi-Format Decode (`MP4`, `WebM`, `AVI`) & Corrupt Rejection | **PASS** | Live `ffmpeg`-generated WebM (`6.7s`) and AVI (`6.0s`) + MP4 (`14.0s`) completed YOLOv8+ByteTrack; 0-byte & corrupt streams returned HTTP `400`. |
| 10 | Remote Cloud CV Cluster (`CV_SERVICE_URL` cloud autoscaling) | **NOT IMPLEMENTED** | Only local or single manually specified worker URL is supported; distributed worker cluster does not exist in repo. |

---

## 5. Automated & Live Verification Summary (Post-Final Edit)

| Check | Scope Type | Result |
| --- | --- | --- |
| `.\node_modules\.bin\eslint.cmd firestore.rules` | Static Security Rules | **PASS** (0 errors) |
| `npm.cmd run lint` (`tsc --noEmit`) | TypeScript Compile | **PASS** (0 errors) |
| `npm.cmd test` (`tsx --test`, 8 test files incl. `cloudHybrid.test.ts`) | Unit + Mocked Cloud + Local API | **52 / 52 PASS** (0 fail, 0 skipped) |
| `npm.cmd run build` (`vite build`) | Production Bundle | **PASS** (built in 1.67s) |
| `cv_worker\.venv\Scripts\python.exe -m unittest test_cv_worker.py -v` | CV Math & Stationary Jitter Tests | **6 / 6 PASS** |
| Isolated `live_e2e_verify.mjs` | Live Node + Python CV Worker | **PASS** (`MP4` 14.0s, `WebM` 6.7s, `AVI` 6.0s, `Demo` 7.75s, `0-byte`/`corrupt` 400, `cross-user` 403, `logout` 401) |
| Live Browser QA (`http://127.0.0.1:3000`) | Real Webview across 4 viewports | **PASS** (`1440x900`, `1366x768`, `768x1024`, `390x844` zero horizontal overflow; upload -> Completed `19.36s` with zero 4xx/5xx) |
