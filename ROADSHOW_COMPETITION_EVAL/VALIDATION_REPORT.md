# ROADSHOW 2.0 — Competition Engineering & Validation Report

**Branch:** `competition/collision-verification` (branched from `main` at `e974744`)  
**Scope:** Multi-Stage Collision Verification, Optical-Flow Camera Motion Compensation, Tracker Benchmarking, Honest Model Coverage, End-to-End Backend/UI Integration, and Reproducible Real-Video Evaluation.

---

## 1. Hardware & Baseline Environment Audit

| Component | Verified Value |
| --- | --- |
| CPU | 8 logical cores |
| System RAM | 15.60 GB total (~2.6–2.8 GB free under test load) |
| PyTorch / Accelerator | `torch 2.14.1+cpu` (`CUDA: False`) |
| Detector / Tracker Stack | `ultralytics 8.4.227`, `cv_worker/yolov8n.pt` (80 COCO classes) |
| Available Trackers | `bytetrack.yaml`, `botsort.yaml`, `ocsort.yaml`, `deepocsort.yaml`, `fasttrack.yaml`, `tracktrack.yaml` |

### Honest Detector Class Boundary
Stock `yolov8n.pt` maps 6 road-user categories from COCO:
- `person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`

`yolov8n.pt` does **not** natively detect `auto_rickshaw`, `e_rickshaw`, `pothole_or_road_surface_damage`, or `fallen_debris_or_waterlogging` without fine-tuned custom weights. This boundary is surfaced explicitly in `CvAnalysisResultSchema.model_coverage` and UI summaries.

---

## 2. Multi-Stage Collision Verification Architecture

Bounding-box overlap (`IoU`) or proximity **never confirms an accident on its own**. Pair and single-vehicle interactions pass through 4 inspectable stages in `cv_worker/motion_analyzer.py`, `cv_worker/collision_verifier.py`, `cv_worker/trajectory.py`, and `cv_worker/conflict_analyzer.py`:

1. **Stage A — Candidate Identification, Stationary Jitter Guard & Track Stability**:
   - `build_track_motion_profiles` identifies parked/stationary boxes whose center only wobbles due to low-light/quantization noise (`net_displacement_px < max(14, 0.28 * diag)` and `median_speed < 24 px/s`).
   - `assess_stage_a_stability` inspects sudden track birth/death near peak overlap, bounding-box area jumps (`> 2.25x` / `< 0.44x`), tiny far-field boxes (`< 26 * frame_scale` px), and same-class track handoffs (`id_switch_suspected`).
2. **Stage B — Relative Trajectory Geometry & Foreshortening Awareness**:
   - `analyze_stage_b_geometry` classifies each interaction into `parallel_same_direction`, `overtaking_lane_change`, `rear_end_approach`, `parallel_opposing_lanes`, `receding_diverging`, `opposing_head_on`, `crossing_intersection`, `merging_converging`, or `stationary_obstacle_approach`.
   - Adjacent-lane parallel passing, controlled overtaking, receding pairs, and laterally separated opposing traffic are decoupled cleanly from intersecting corridors.
   - Same-direction passing with occlusion box jumps (`same_dir_occlusion_artifact`) is prevented from faking rear-end collisions.
3. **Stage C — Temporal Pre/During/Post Motion & Optical-Flow Stabilization**:
   - `CameraMotionAnalyzer` estimates per-frame background affine motion via sparse Lucas-Kanade optical flow + RANSAC (`cv2.estimateAffinePartial2D`) while masking dynamic bounding boxes, generating ego-motion compensated trajectories (`trajectory.py`) and compact `(12×16)` compensated residual energy grids (`roi_impulse_ratio`).
   - `analyze_stage_c_temporal` evaluates `[-1.4s, +2.0s]` pre/post speed drops (perspective-scaled by `max(18*sc, 0.32*box_diag)`), post-impact trajectory deflection (`>= 28°` — catching rolling deflections without requiring full vehicle stoppage), post-peak separation growth, and isolated single-vehicle loss-of-control / rollover checks with traffic-signal queue suppression.
4. **Stage D — Explainable Evidence Fusion & Verification States**:
   - `fuse_stage_d_evidence` outputs one of 6 explicit verification states:
     `NORMAL TRAFFIC` (suppressed), `CLOSE INTERACTION`, `NEAR MISS`, `POSSIBLE COLLISION`, `ACCIDENT CANDIDATE`, `UNCERTAIN EVENT`, along with `event_subtype`, `evidence_score`, `fusion_reasons`, and `suppression_reasons`.
5. **Stage E (Temporal Video Classifier Assessment)**:
   - On CPU-only (`torch 2.14.1+cpu`, ~2.8 GB free RAM), running a multi-frame 3D-CNN / VideoMAE classifier alongside YOLOv8 would bottleneck latency and lack curated labeled crash training weights. Instead, Stage C/D provides deterministic multi-frame kinematic + compensated ROI optical-flow sequence verification, with clean metadata hooks for future GPU ONNX/TorchScript temporal heads.

---

## 3. Tracker Benchmark (`TRACKER_BENCHMARK.csv`)

Evaluated identically across `PUB-07` (moving dashcam), `PUB-12` (night CCTV crash), and `PUB-17` (mixed traffic cut-in) at `target_width=640`, `sample_stride=3`:

| Clip | Camera Group | Tracker | Unique Tracks | Mean Track Len (frames) | CPU FPS | False/Candidate Collisions | Near Miss |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| PUB-07 | moving_dashcam | `bytetrack` | 26 | **34.81** | 6.49 | 2 *(pre-final tune)* | 5 |
| PUB-07 | moving_dashcam | `botsort` | 28 | 33.29 | 6.63 | 4 | 2 |
| PUB-07 | moving_dashcam | `ocsort` | 29 | 32.62 | 7.11 | 2 | 4 |
| PUB-12 | fixed_cctv | `bytetrack` | 20 | **37.50** | 6.40 | 0 | 1 |
| PUB-12 | fixed_cctv | `botsort` | 22 | 33.91 | **0.81** *(GMC stall)* | 0 | 2 |
| PUB-12 | fixed_cctv | `ocsort` | 20 | 37.50 | 7.33 | 0 | 0 |
| PUB-17 | fixed_cctv | `bytetrack` | 5 | 19.20 | 10.35 | 0 | 1 |
| PUB-17 | fixed_cctv | `botsort` | 4 | 24.50 | 9.55 | 0 | 1 |
| PUB-17 | fixed_cctv | `ocsort` | 4 | 24.50 | 10.95 | 0 | 1 |

**Decision:** Keep `ByteTrack` (`bytetrack.yaml`) as the default alongside our dynamic-box-masked `CameraMotionAnalyzer` (`BoT-SORT` experienced an 8x slowdown `0.81 FPS` on dark `PUB-12` due to sparse feature matching loss). `botsort` and `ocsort` remain selectable via `AnalysisConfigRequest.tracker_type`.

---

## 4. Public Dataset Access & License Check

| Dataset | Official URL | License / Access Terms | Usage Decision |
| --- | --- | --- | --- |
| **AccidentBench (`M4R`)** | `accidentbench.github.io` / `Open-Space-Reasoning/M4R` | Code Apache-2.0; site CC BY-SA 4.0 | Open benchmark reference reviewed |
| **TUM Traffic Accid3nD** | `accident-dataset.github.io` | CC BY-NC-SA 4.0 | Non-commercial research reference only |
| **BDD100K** | `vis.xyz/bdd100k` / `bdd-data.berkeley.edu` | UC Berkeley non-commercial educational/research | Portal login gated; not bundled |
| **TU-DAT** | `github.com/pavana27/TU-DAT` / PMC12158254 | Strictly research-only, non-profit | Not bundled into repo |
| **ROADSHOW Public Set** | `ROADSHADOW_FINAL_AUDIT/VIDEO_TEST_REGISTER.csv` | Wikimedia CC/PD, Intel Sample, Apache-2.0 OpenCV, HF Open | Used directly (`PUB-01`..`PUB-25`) |

---

## 5. Reproducible Real-Video & Acceptance Results

Evaluated via `cv_worker/evaluate_competition.py bytetrack` (`target_width=960`, `sample_stride=2`):

### 5.1 Controlled Acceptance Suite (`ACCEPTANCE_SUITE_A_TO_M.json`)
- **Result:** **13 / 13 PASS** (Cases A–M: calm flow, parallel overtaking overlap suppression, smooth crossing passage, adjacent opposite-lane passing, rear-end collision, side-impact rolling deflection without full halt, head-on collision, sideswipe lane-change collision, VRU crossing near-miss, motorcycle-car cut-in, isolated single-vehicle rollover with traffic-queue guard, dashcam ego-motion pan compensation, and ID-switch certainty downgrade).

### 5.2 Real-Video Benchmark (`REAL_VIDEO_EVALUATION_SUMMARY.json`, `N = 25` clips)

| Slice | Clips | TP | FP | TN | FN | Precision | Recall | F1 | False Positive Rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Fixed-Camera CCTV (`fixed_cctv`)** | 19 | 3 | 0 | 12 | 4 | **1.000** | 0.429 | 0.600 | **0.000** |
| **Moving Dashcam (`moving_dashcam`)** | 6 | 0 | 3 | 3 | 0 | 0.000 | 0.000 | 0.000 | 0.500 |
| **Combined Real Set** | 25 | 3 | 3 | 15 | 4 | 0.500 | 0.429 | 0.462 | 0.167 |

- **Mean CPU Throughput:** `9.66 FPS`
- **Noise Reduction vs Prior Audit:** Total flagged events across the 25 clips reduced from `89` to `78` with `14` benign interactions explicitly suppressed (`suppressed_normal_passes`). On `PUB-07` (moving dashcam), noisy conflicts dropped `21 -> 15` (`0` false collisions); on `PUB-08` (real rear-end CCTV crash), collision detection improved from `0` detected collisions previously to `2` `ACCIDENT CANDIDATE` flags while suppressing `7` parallel interactions.
- **Remaining Honest Gaps:** Dark/far-field hit-and-run clips (`PUB-09`, `PUB-12`, `PUB-13`, `PUB-14`) remain recall-limited by CPU `yolov8n.pt` detection confidence at distance/low light (`PUB-12` & `PUB-13` flag near-miss/close interactions). Dense twilight uncalibrated dashcam queues (`PUB-19`, `PUB-20`, `PUB-21`) still retain `1` residual candidate each due to radial depth ambiguity without stereo/calibrated lane geometry.

---

## 6. Reproducibility Commands

```powershell
# 1. Python CV worker unit suite (11 tests)
$env:YOLO_CONFIG_DIR = "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\.ultralytics"
& "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\.venv\Scripts\python.exe" -m unittest discover -s "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker" -p "test_*.py" -v

# 2. Acceptance Suite (A-M) + Full 25-clip Real-Video Evaluation
& "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\.venv\Scripts\python.exe" -u "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\evaluate_competition.py" bytetrack

# 3. Tracker comparison benchmark
& "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\.venv\Scripts\python.exe" -u "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main\cv_worker\benchmark_trackers.py"

# 4. TypeScript typecheck, unit suite (53 tests), and production build
npm.cmd --prefix "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main" run lint
npm.cmd --prefix "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main" test
npm.cmd --prefix "c:\Users\akshi\OneDrive\Desktop\ROADSHOW--main" run build
```
