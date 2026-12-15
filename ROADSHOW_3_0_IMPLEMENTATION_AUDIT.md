# ROADSHOW 3.0 — Implementation Audit (Phase 0)

**Product:** ROADSHOW 3.0 — AI-Powered Road Safety Intelligence Platform  
**Tagline:** *SEE THE RISK BEFORE THE CRASH.*  
**Team:** Akshit Patel & Shrey Patel  
**Target Evaluation:** IIT Madras Hackathon  
**Audit Baseline Commit:** `21412a0` (`main`)

---

## 1. Existing Stack & Architecture Inventory

| Layer | Technology & Key Files | Current Status |
|---|---|---|
| **Frontend SPA** | React `19.0.1`, TypeScript `7.0.2`, Vite `8.3.0`, Tailwind CSS v4, React Router `7.18.7`, Recharts `3.11.1`, Leaflet `1.9.4`, Lucide React (`30` pages in `src/pages/`) | Working |
| **Backend API & Persistence** | Node.js `v24.18.0`, Express `4.21.2`, Multer `2.5.0`, built-in `node:sqlite` WAL (`src/server/sqliteDb.ts`), local filesystem storage (`ROADSHADOW_DATA/`) | Working |
| **Computer Vision Worker** | Python `3.10.22` FastAPI (`cv_worker/main.py`), `yolov8n.pt` + ByteTrack (`cv_worker/tracker.py`), `CameraMotionAnalyzer` (`cv_worker/motion_analyzer.py`), 4-stage collision verifier (`cv_worker/collision_verifier.py`), `RDD2022` road damage (`cv_worker/road_damage_analyzer.py`), FFmpeg H.264 pipe (`cv_worker/utils.py`) | Working |
| **AI & Grounded Summaries** | Google Gemini (`@google/genai`, `gemini-3.5-flash-lite` + `gemini-3.6-flash` fallback) + deterministic retrieval consultant (`src/engine/safetyConsultant.ts`) | Working |
| **3D Digital Twin / WebGL** | None (`three` / `@types/three` not installed; `JunctionImprovementLabPage` uses 2D schematic only) | **Missing** |

---

## 2. Detailed Module Status Audit

### 1) What Already Works
- End-to-end video upload (`<=250 MB` default, FFmpeg probe, SHA-256 deduplication) -> background queued job -> batched `YOLOv8n + ByteTrack` -> 4-stage collision verification (`TTC`, `PET`, closing speed, camera motion compensation) -> annotated H.264 MP4 + screenshot extraction -> SQLite WAL storage + `ROADSHADOW_DATA` files.
- `RDD2022` road-damage detector (`D00`, `D10`, `D20`, `D40`), Traffic Intelligence, Road Risk Engine (`EXPERIMENTAL` labeled), Conflict Fingerprints clustering (`src/engine/conflictFingerprint.ts`), Phase 6 Command Centre / Incidents / Inspections / Maintenance workflows, and 8-section PDF/CSV/JSON report exports.
- Existing automated suites (`58/58` Node tests, `15/15` Python CV tests).

### 2) What Partially Works / Must Be Upgraded for ROADSHOW 3.0
- **Conflict Fingerprints (`ConflictFingerprintsPage.tsx`):** Computes clusters by `(locationId, conflictType, roadUserCombo, timeSlot)` and renders a 2D heatmap (`SpatialConflictHeatmap.tsx`), but lacks full multi-criteria filters (Date, Time, Road-user, Conflict category, Review status, Location), explicit human-reviewed counts per fingerprint, explainability pills showing exact grouping rules, and a 3D Digital Twin inspection link.
- **Safety Simulator (`JunctionImprovementLabPage.tsx`, `digitalTwinSimulator.ts`):** Evaluates 8 preset interventions using bounded diminishing-return math (`SIMULATED`), but renders only a 2D view and lacks interactive layout element placement (crosswalk position, lane divider, turning curb/channelizer, traffic-calming speed hump) + 3D layout comparison.
- **Validation & Human Review (`ConflictEventsPage.tsx`):** Supports marking events `Confirmed` / `False positive` / `Uncertain`, but has **no** dedicated Validation Lab (`ValidationLabPage`), **no** missed-event recording store, and **no** live human-vs-AI Precision / Recall / F1 / FPR metrics grouped by road-user class or lighting condition.
- **Vulnerable Road User (VRU) Intelligence:** VRU weights exist in `riskScoring.ts` and counts exist in `traffic_intelligence.py`, but there is **no** dedicated VRU Intelligence page analyzing pedestrian crossings, two-wheeler conflicts, turning interactions, occlusion, continuity, and class uncertainty.
- **Intervention Engine (`RecommendationsPage.tsx`, `actionEngine.ts`):** Links fingerprints to actions, but should surface explicit supporting video links, investigation steps, uncertainty, and engineer-review gates for ROADSHOW 3.0.

### 3) What Is Missing Completely
1. **3D Road Visualisation & Image-to-3D Road Reconstruction Engine:**
   - No `three` / WebGL interactive 3D intersection viewer yet.
   - No single/multi-photograph road-surface/lane/boundary/orientation analyzer + assisted manual layout annotation editor + side-by-side original photo comparison.
   - No 3D road-user trajectory mapping synced bidirectionally with the HTML5 video player (`video.currentTime` <-> 3D conflict point `#CF-xxx` highlight and vice versa).
2. **ROADSHOW 3.0 Unified Navigation, Branding & Competition Docs:**
   - Missing top-level navigation paths for `3D Road Visualisation`, `Vulnerable Road Users`, `Validation Lab`, `Safety Simulator`, and unified ROADSHOW 3.0 identity (`SEE THE RISK BEFORE THE CRASH.`, Akshit Patel & Shrey Patel, IIT Madras Hackathon).
   - Missing 7 `ROADSHOW_3_0_*.md` competition documents.

---

## 3. Dependency & Library Decisions
- **Add `three` + `@types/three`:** Works directly with React `19.0.1` + TypeScript `7.0.2` + Vite `8.3.0` without React 18 peer-dependency conflicts (unlike `@react-three/fiber` v8), supports `OrbitControls`, WebGL raycasting, clean procedural asphalt/lane/crosswalk/vehicle meshes, optional simplified mode for weaker GPUs, and graceful 2D fallback if WebGL is unavailable.

---

## 4. Safest Phased Implementation Sequence
1. **Phase 0 (This Audit + Clean Baseline):** Verify `58/58` Node + `15/15` Python tests pass cleanly on `21412a0`.
2. **Phase 1–3 (Core 3D Spatial, Photo Reconstruction, VRU & Validation Engines):** Add `three` & `@types/three`, build `src/engine/road3dScene.ts`, `src/engine/vruIntelligence.ts`, and `src/engine/validationLab.ts` with full unit tests.
3. **Phase 4 (Backend SQLite v6 + REST APIs):** Add additive tables `road_3d_scenes` and `missed_events` in `sqliteDb.ts` + clean authenticated/demo-isolated routes in `workspaceRoutes.ts` (`GET/POST /api/workspace/3d-scenes`, `GET/POST/DELETE /api/workspace/missed-events`, `GET /api/workspace/validation-metrics`) + update `RoadshadowContext.tsx`.
4. **Phase 5–8 (UI Modules):**
   - `Road3DViewport.tsx` + `Conflict3DPage.tsx` (`/3d-conflicts`) with Photo-to-3D Reconstruction, Assisted Boundary/Lane/Crossing/Dimension Editor, Restrained Priority Conflict Markers (`#CF-001` Red/Amber/Teal/Grey), and **Synchronised Video <-> 3D Player**.
   - `ValidationLabPage.tsx` (`/validation-lab`) with human review queue, missed-event recording, Precision/Recall/F1/FPR strictly from labelled samples, class/lighting breakdowns, and report export.
   - `VruIntelligencePage.tsx` (`/vru-intelligence`) with Pedestrian, Two-Wheeler, Cyclist & Auto-rickshaw uncertainty analysis.
   - Upgraded `ConflictFingerprintsPage.tsx` (all filters, explainable clustering, 3D deep-link), `JunctionImprovementLabPage.tsx` (interactive Before/After layout editor + 3D/2D comparison labeled `SIMULATED`), and `RecommendationsPage.tsx`.
5. **Phase 9 (Unified ROADSHOW 3.0 Navigation, Palette & Branding):** Integrate clean `ROADSHOW 3.0` navigation across all 12 core areas while preserving all Phase 1–7 Command Centre & Ops routes.
6. **Phase 10 (Testing, Security Audit, 7 Docs & Git Push):** Add thorough unit & integration tests, generate all 7 `ROADSHOW_3_0_*.md` docs strictly from measured results, verify zero secrets/debug clutter, commit `feat: upgrade ROADSHOW to 3.0 with 3D Conflict Fingerprint Intelligence`, and push to `origin/main`.
