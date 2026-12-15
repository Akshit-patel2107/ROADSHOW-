# ROADSHOW 3.0 — Known Limitations & Engineering Boundaries

**Product:** ROADSHOW 3.0 (*SEE THE RISK BEFORE THE CRASH.*)  
**Team:** Akshit Patel & Shrey Patel  

ROADSHOW 3.0 is built on an evidence-first architecture. All limitations below are explicitly surfaced in the UI and reports rather than masked behind synthetic scores:

1. **Uncalibrated Monocular Spatial Projection**
   - Single road photographs and uncalibrated CCTV/dashcam clips do not contain true 3D depth or metric camera intrinsics/extrinsics.
   - Without a 4-point ground-plane homography calibration (`calibration.valid && calibration.mode === 'calibrated'`), 3D positions and image-plane distances are explicitly marked **"Approximate visual reconstruction — uncalibrated"** and should not be cited as exact real-world meter measurements.

2. **Image-to-3D Structural Approximation**
   - Photo-to-3D reconstruction (`analyzeRoadPhotoPixels`) extracts lower-ROI asphalt tonal coverage and directional edge density heuristics to propose road topology and orientation, supported by assisted manual boundary/lane/crosswalk editing and side-by-side original photo comparison.
   - It is an engineering visual twin aid—not lidar/photogrammetry surveying.

3. **Before-and-After Safety Simulator (`SIMULATED`)**
   - Scenario comparisons and deflected paths in `/improvement-lab` are analytical simulations driven by configurable assumptions (`speedCalmingReductionPct`, `crossingSetbackMeters`, `signalProtectionSplitSec`, `restrictHeavyTurnZones`).
   - All trajectory outputs carry an explicit **`SIMULATED`** label and do not constitute validated before/after crash-reduction guarantees.

4. **Standard COCO Detector Coverage on Mixed Indian Traffic**
   - The base `yolov8n.pt` COCO detector detects `person`, `bicycle`, `motorcycle`, `car`, `bus`, and `truck`, while custom local vehicle classes such as `auto_rickshaw` and `scooter` depend on class-mapping heuristics or dedicated fine-tuned weights when available.
   - Small Vulnerable Road Users (VRUs) under occlusion, glare, rain, or low illumination (`detectionConfidence < 0.55`) are surfaced in `/vru-intelligence` as uncertainty-flagged items requiring human verification.

5. **Validation Lab Ground Truth Requirement**
   - Precision, Recall, F1 Score, and False-Positive Rate require human labels (`Verified`, `False positive`) plus logged Missed Events (`FN`). When sample size `N = 0`, metrics report `Insufficient GT` rather than showing placeholder accuracy numbers.

6. **Decision-Support Role Only**
   - ROADSHOW 3.0 supports traffic safety analysts and municipal engineers in triage and inspection prioritization. Final civil engineering designs require certified site audits.
