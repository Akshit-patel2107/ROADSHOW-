# ROADSHOW MASTER PRO MAX (Phases 2–5) — Engineering & Validation Report

**Branch:** `competition/collision-verification`  
**Audit Date:** 2026-12-07  
**Architecture Preserved:** Existing React 19 + Vite frontend, Express + SQLite WAL (`better-sqlite3`) backend, FastAPI `cv_worker` (YOLOv8n + ByteTrack), and Stage A–D multi-stage collision verification engine.

---

## 1. Phase-by-Phase Implemented Architecture

### Phase 2 — Road Damage & Infrastructure Defect Detection
- **Real Pretrained Weights:** `cv_worker/models/rdd2022_yolov8n.pt` (`6,251,050` bytes, `AGPL-3.0`, sourced from `dronefreak/rdd2022-yolov8n`), covering 4 standardized classes: `longitudinal_crack` (`D00`), `transverse_crack` (`D10`), `alligator_crack` (`D20`), and `pothole` (`D40`).
- **Unsupported Classes Explicitly Blocked:** `waterlogging`, `road_debris`, `broken_road_edges`, and `damaged_road_markings` are omitted from detection outputs and explicitly surfaced under `unsupportedCategories` (`BLOCKED`).
- **Image Quality Gate (`cv_worker/road_damage_analyzer.py`):** Per-frame evaluation for darkness/low lighting, Laplacian motion blur, glare, camera shake, and severe occlusion (`COMPLETED`, `PARTIAL_QUALITY_DEGRADED`, `LOW_VISIBILITY_INSUFFICIENT_EVIDENCE`).
- **Temporal Duplicate Defect Grouping (`RoadDefectAssociator`):** Tracks persistent road defects across moving-camera panning/driving frames using overlap and normalized displacement thresholds, persisting 1 grouped defect (`DEF-0001`) instead of per-frame duplicates, with best-frame JPEG evidence (`def_<videoId>_<idx>.jpg`).
- **Severity vs. Confidence Separation:** Visual severity (`LOW`, `MODERATE`, `HIGH`, `CRITICAL`, `UNKNOWN`) reflects bbox area ratio and central driving-path position, kept strictly distinct from detector confidence and returning `UNKNOWN` when frame quality is insufficient.
- **Database & API:** SQLite Migration v4 (`road_defects` table + `video_analyses.road_damage_json`), `GET /api/road-damage`, `PATCH /api/road-damage/:defectId/inspect`, and `src/pages/RoadDamagePage.tsx`.

### Phase 3 — Advanced Traffic Intelligence & Behaviour Analysis
- **Track-ID Counting (`cv_worker/traffic_intelligence.py`):** Unique track ID counting (filtering sub-minimum short tracklets and reporting `identityCompleteness` fragmentation stats), horizontal/configurable `counting_lines`, and polygon `virtual_zones`.
- **Density & Congestion:** Frame-occupancy and concurrent vehicle tracking across intervals (`LOW`, `MODERATE`, `HIGH`, `VERY HIGH`) plus temporal congestion event detection separating persistent queues from brief signal stops (flagging uncertainty on clips `<15s`).
- **Calibration-Honest Behavior:**
  - `wrong_way_status` stays `REQUIRES_DIRECTION_CONFIG` unless `expected_direction_deg` is explicitly configured (preventing arbitrary counter-flow false positives).
  - Sudden braking and abrupt lateral maneuvers explicitly disclose pixel-space apparent motion limitations when uncalibrated.
- **Database & API:** `traffic_analytics` table + `video_analyses.traffic_intelligence_json`, `GET /api/traffic-intelligence`, and `src/pages/TrafficIntelligencePage.tsx`.

### Phase 4 — Explainable Road Risk Intelligence (`EXPERIMENTAL`)
- **Multi-Source Engine (`src/engine/roadRiskEngine.ts`):** Combines verified/candidate collisions, Stage A–D near-misses, grouped RDD2022 surface defects (by unique defect, never frame duplicates), persistent congestion, configured wrong-way events, sudden braking, density bonus, and `dataCompletenessPct`.
- **Anti-Fabrication Guards:**
  - Explicitly labeled `isExperimentalModel: true` (`EXPERIMENTAL — Uncalibrated heuristic multi-factor decision-support score`).
  - Returns `INSUFFICIENT DATA` (`riskScore: null`) when completed footage or visual visibility is insufficient (never marking missing/dark video as safe `LOW`).
  - Enforces `LOCATION NOT AVAILABLE` when genuine GPS metadata is absent.
  - Excludes `UNCERTAIN EVENT` / `Uncertain` detections from collision point inflation and logs explicit limitations.
- **Database & API:** `risk_assessments` table + `video_analyses.experimental_risk_json`, `GET /api/risk-intelligence`, and `src/pages/RiskIntelligencePage.tsx`.

### Phase 5 — Unified AI Video Understanding, Consistency Guard & Reporting
- **Extended Summary & Export:** `src/engine/videoIntelligenceSummary.ts`, `src/engine/videoIntelligencePdf.ts`, and `src/components/AiVideoIntelligencePanel.tsx` incorporate Sections 9–11 (`roadDamageAnalysis`, `trafficOverviewExtended`, `riskInsights`) plus automated `consistencyAudit` checks against stored tracks and verified collisions.
- **Offline-First Q&A Consultant (`src/engine/safetyConsultant.ts` + `src/components/ConsultantPanel.tsx`):** Retrieves grounded incident, defect (`DEF-*`), traffic density/congestion, and experimental risk answers with explicit citations and zero dependence on paid cloud APIs (`deterministic_retrieval` fallback verified with `GEMINI_API_KEY` unset).

---

## 2. Quantitative & End-to-End Verification Results

1. **RDD2022 Quantitative Evaluation (30 Labeled Validation Images, `PHASE2_RDD2022_LABELED_METRICS.json`):**
   - `pothole (D40)`: `TP=10, FP=6, FN=0, Precision=0.625, Recall=1.000, F1=0.769`
   - `longitudinal_crack (D00)`: `TP=10, FP=2, FN=2, Precision=0.833, Recall=0.833, F1=0.833`
   - `transverse_crack (D10)`: `TP=12, FP=2, FN=6, Precision=0.857, Recall=0.667, F1=0.750`
   - `alligator_crack (D20)`: `TP=2, FP=1, FN=2, Precision=0.667, Recall=0.500, F1=0.572`
   - *Domain generalization limitation observed:* On close-up top-down macro repair photos (`pothole_01..03.jpg`), forward-view RDD2022 weights yield low activation; daytime forward street/dashcam imagery activates reliably (`RD-05` `alligator_crack` `0.656`).
2. **Python Unit & Logic Suite (`python -m unittest discover -s cv_worker -p "test_*.py" -v`):** `15/15` tests passed.
3. **Node/TypeScript Unit & Integration Suite (`npm.cmd test`):** `56/56` tests passed (covering rules, Stage A–D collisions, Phase 4 `INSUFFICIENT DATA`/no-fake-GPS/`EXPERIMENTAL` risk engine, Phase 5 `consistencyAudit` + Q&A retrieval, and SQLite Migration v4 CRUD + RBAC).
4. **Live End-to-End API Integration (`e2e_pro_max_verify.py` against `http://127.0.0.1:3000` + `:8000`):**
   - Panning road-damage clip (`crack_05.jpg` panning MP4): `5` raw detections grouped into `1` unique defect (`DEF-0001`, `alligator_crack`, `peakConfidence 0.897`, `camera_shake` quality flag), evidence screenshot written, `PATCH /api/road-damage/:id/inspect` updated to `VERIFIED`.
   - Traffic clip (`test_assets/vehicles_6s.mp4`): `7` unique vehicles tracked, density `MODERATE`, `wrongWayStatus: "REQUIRES_DIRECTION_CONFIG"`, near-misses extracted, `videoAssessments` returned `LOCATION NOT AVAILABLE`, `locationAssessments` returned verified `22.55940, 72.95620`, `aiSummary.consistencyAudit.passed === true`, and `POST /api/ai/consultant` succeeded with `GEMINI_API_KEY` unset (`deterministic_retrieval`).

---

## 3. Known Limitations & Honest Engineering Boundaries
- **Physical Depth & Calibration:** Monocular bounding boxes estimate 2D road-plane extent, not physical crack/pothole depth in cm or calibrated speed (`km/h`) without 4-point ground homography.
- **Missing Defect Classes:** Waterlogging, loose debris, broken road shoulders/edges, and damaged markings remain `BLOCKED` until dedicated open weights are trained/supplied.
- **Wrong-Way Configuration:** Intentionally disabled (`REQUIRES_DIRECTION_CONFIG`) unless lane/corridor direction (`expected_direction_deg`) is configured by the operator.
- **Risk Index Calibration:** Phase 4 scores remain `EXPERIMENTAL` decision-support indicators until calibrated against multi-year field crash epidemiology.
