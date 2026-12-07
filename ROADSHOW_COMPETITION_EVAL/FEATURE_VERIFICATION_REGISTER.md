# ROADSHOW — Persistent Feature Verification Register

Status Legend:
- **PROPOSED**: Planned, not yet implemented.
- **IMPLEMENTED**: Code & DB/UI integration completed.
- **TESTED**: Verified on automated unit/integration test cases.
- **VALIDATED**: Evaluated quantitatively against labelled ground-truth data or documented test set.
- **BLOCKED**: Requires unavailable data, model weights, credentials, or infrastructure.

| Phase | Feature | Status | Evidence / Notes | Limitations |
|---|---|---|---|---|
| Phase 1 | Multi-stage collision verification (Stage A–D) & false-positive IoU suppression | VALIDATED | Evaluated across 25 real/public benchmark clips + `test_cv_worker.py` (`11/11` core tests) | Lower recall on extreme dark/low-res CCTV |
| Phase 2 | Pothole detection (`D40`) | VALIDATED | `rdd2022_yolov8n.pt` evaluated on 30 real labeled RDD2022 validation images (`Precision 0.625, Recall 1.000, F1 0.769`) + real road clips | Monocular 2D bbox only; no calibrated physical depth in cm; lower sensitivity on close-up macro shots |
| Phase 2 | Crack detection (`D00`, `D10`, `D20`) | VALIDATED | Evaluated on 30 real labeled RDD2022 images (`D00 F1=0.833, D10 F1=0.750, D20 F1=0.572`) + `RD-05`, `PUB-12`, and panning live E2E (`5` obs -> `1` grouped defect) | Hairline cracks depend on sharpness and street perspective |
| Phase 2 | Secondary defects (waterlogging, debris, broken edge, markings) | BLOCKED | No open pretrained weights integrated yet | Explicitly listed under `unsupportedCategories` and never hallucinated |
| Phase 2 | Image quality assessment & visibility gate | TESTED | Verified brightness, blur, glare, shake, occlusion & `PARTIAL_QUALITY_DEGRADED` on `PUB-03`, `PUB-12`, `test_phase2_phase3.py`, and live E2E | Thresholds are pixel-heuristic (`blur_var`, `mean_luma`, `glare_pct`, `shake_px`) |
| Phase 2 | Duplicate defect association & grouping | TESTED | Verified `VID-PAN-01` panning eval (`9` raw -> `2` unique), live E2E panning MP4 (`5` raw -> `1` unique), and `RoadDefectAssociator` unit test | Fast camera jumps without temporal overlap may create separate defect records |
| Phase 2 | Road damage severity vs confidence separation | TESTED | Verified `UNKNOWN` severity on dark/insufficient frames even at high confidence (`test_phase2_phase3.py`) | Qualitative footprint severity (`areaRatio` + driving path), not depth in mm |
| Phase 3 | Vehicle classification & ByteTrack IDs | VALIDATED | Stock COCO 6 classes (`person, bicycle, car, motorcycle, bus, truck`) across 25 real videos + live E2E | Auto-rickshaw/e-rickshaw/scooter map to nearest COCO vehicle classes |
| Phase 3 | Unique vehicle counting & counting lines / virtual zones | TESTED | Verified in `traffic_intelligence.py` (`line_mid_horizontal`, `virtual_zones`, short-tracklet filtering, fragmentation warnings) & `test_phase2_phase3.py` | Heavy occlusion/ID switches may split identities (`identityCompleteness.fragmentationRatio`) |
| Phase 3 | Traffic density estimation | TESTED | Verified occupancy + concurrency timeline (`LOW/MODERATE/HIGH/VERY HIGH`) in `test_phase2_phase3.py` and live `vehicles_6s.mp4` E2E (`MODERATE`, `7` unique vehicles) | Perspective-uncalibrated occupancy when homography is absent |
| Phase 3 | Congestion detection (queue vs signal stop) | TESTED | Temporal stationary-queue detection (`>=5s`, queue size, signal-release distinction) in `traffic_intelligence.py` | Short clips (`<15s`) cannot distinguish temporary signal waits from persistent congestion |
| Phase 3 | Wrong-way detection | TESTED | Strictly gated behind configured `expected_direction_deg` (`REQUIRES_DIRECTION_CONFIG` verified in unit test and live E2E) | Requires explicit corridor flow angle (`expected_direction_deg`) to emit wrong-way flags |
| Phase 3 | Sudden braking & abnormal movement | TESTED | Verified kinematic deceleration & deflection in pixel/world units with explicit uncalibrated labeling | Image-plane apparent decel only unless calibrated 4-point homography is active |
| Phase 3 | Near-miss detection | VALIDATED | Integrated with Stage A–D TTC/PET collision verifier (`test_cv_worker.py` + live `vehicles_6s.mp4` E2E) | Perspective distances approximate unless calibrated |
| Phase 4 | Unified explainable risk assessment (`EXPERIMENTAL`) | TESTED | Verified in `engine.test.ts`, live `/api/risk-intelligence` E2E (`videoAssessments` + `locationAssessments`), `INSUFFICIENT DATA` guard, and `UNCERTAIN EVENT` exclusion | Heuristic multi-factor index labeled `EXPERIMENTAL` (not epidemiologically calibrated) |
| Phase 4 | Geographic risk intelligence (genuine GPS / unavailable) | TESTED | Verified real GPS propagation (`22.55940, 72.95620` on location) vs `LOCATION NOT AVAILABLE` on GPS-less video in `engine.test.ts` & live E2E | Relies on camera/location/video GPS metadata; never synthesizes coordinates |
| Phase 5 | Unified AI Video Understanding, Consistency Audit & Q&A Retrieval | TESTED | Verified in `engine.test.ts` (`consistencyAudit`), `ConsultantPanel.tsx`, and live `/api/ai/consultant` (`GEMINI_API_KEY` unset -> `deterministic_retrieval`) | Gemini LLM enhancement optional; full telemetry summary/PDF/Q&A runs offline/local-first |
| Phase 5 | Evidence timeline, interactive UI pages & PDF/JSON export | TESTED | Built cleanly (`vite build`), routed in `Navigation.tsx` & `App.tsx`, inspected via `/api/road-damage`, `/api/traffic-intelligence`, `/api/risk-intelligence`, and `AiVideoIntelligencePanel.tsx` | Automated Playwright DOM clickthrough of all 3 new React pages pending manual/browser pass |
| Phase 6 | Command Centre & chronological operational feed | TESTED | Verified DB aggregation & candidate vs verified separation in `phase6.test.ts` + `/command-centre` | None |
| Phase 6 | Video source registry & real TCP stream probes | TESTED | Verified SSRF rejection, honest `CONNECTED`/`DISCONNECTED` state (`phase6.test.ts` & `LiveAnalysisPage.tsx`) | Continuous live RTSP frame relay (`BLOCKED` until dedicated relay worker is provisioned) |
| Phase 6 | Incident lifecycle, verification & immutable history | TESTED | Verified transition rules, mandatory `resolutionNotes`, duplicate guard, & history (`phase6.test.ts`) | None |
| Phase 6 | Field inspections, before/after photos & maintenance closure | TESTED | Verified multipart photo evidence, GPS guard, and reviewer closure RBAC (`phase6.test.ts`) | None |
| Phase 6 | Multi-organisation isolation & 6-role backend RBAC | VALIDATED | Verified HTTP 403 role & cross-org isolation across `SUPER_ADMIN`, `FIELD_INSPECTOR`, `VIEWER`, and Org B (`phase6.test.ts`) | None |
| Phase 6 | Deduped notifications, SLA escalation & authority operational reports | TESTED | Verified dedup suppression, overdue task escalation, metrics exclusions, & `/api/phase6/system-health` | Email/SMS external dispatch remains unconfigured (`BLOCKED` unless SMTP/SMS added) |
