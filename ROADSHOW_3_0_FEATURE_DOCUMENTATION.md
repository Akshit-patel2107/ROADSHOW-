# ROADSHOW 3.0 — Feature Documentation

**Product:** ROADSHOW 3.0 — AI-Powered Road Safety Intelligence Platform  
**Tagline:** *SEE THE RISK BEFORE THE CRASH.*  
**Authors:** Akshit Patel & Shrey Patel  

---

## Core Intelligence & Safety Workflows

### 0. One-Click Automated Video Analysis (`/upload` -> `/video-analysis/:videoId`)
- Clicking **`ANALYSE VIDEO`** on `/upload` displays a live **12-Module Processing Pipeline Ledger** (`Video upload & validation`, `Frame extraction`, `AI object detection`, `Multi-object tracking`, `Trajectory extraction`, `Conflict detection`, `Conflict fingerprints`, `3D road scene generation`, `VRU intelligence`, `Risk insights & interventions`, `Annotated video`, `Automatic report generation`) with honest module statuses (`Waiting`, `Processing`, `Completed`, `Completed with limitations`, `Failed`, `Not available`).
- On completion, the UI automatically transitions into the unified **Video Investigation Workspace** (`/video-analysis/:videoId`) with linked tabs: **Unified Video & Overview**, **3D Conflict Map** (`Road3DViewport`), **Conflict Fingerprints (`#CF-xxx` click-to-sync video + 3D)**, **VRU, Risk & Interventions**, and **Validation & Auto-Report**.

### 1. 3D Conflict Fingerprint Visualisation (`/3d-conflicts`)
- **Inputs Supported:** Traffic Video (`A`), Single Road Photo (`B`), Multi-Photo Reference (`C`), Existing Trajectory Output (`D`), Assisted Manual Road Layout (`E`).
- **Interactive Three.js Viewport (`Road3DViewport.tsx`):** Rotate, zoom, pan, Perspective vs Top-Down toggle, camera reset, layer visibility toggles (Trajectories, Road Users, Heatmap, `#CF` Labels), and **Low-GPU Mode** simplified geometry option (plus automatic 2D SVG fallback if WebGL is unavailable).
- **Restrained Review-Priority Legend:**
  - **Red (`#C65346`):** High-priority candidate requiring review
  - **Amber (`#E9B94D`):** Medium-priority candidate requiring review
  - **Teal (`#398B78`):** Informational interaction
  - **Grey (`#7C8B85`):** Uncertain or insufficient evidence
- **Synchronized Video <-> 3D Inspector:** Selecting a `#CF-xxx` point in 3D seeks the video to `timestampSec`; playing/scrubbing the video animates tracked road users in 3D. Reviewers can Verify, Mark Uncertain, or Reject False Positives directly from the evidence card.

### 2. Conflict Fingerprint Intelligence (`/fingerprints`)
- Clusters deduplicated non-false-positive interactions sharing location, conflict type, road-user pair, 2–3 hour time window, and spatial zone (`calibrated_meters` when calibrated, `image_space_zone` otherwise).
- Multi-attribute filter bar: Location, Conflict Category, Road User Class, Time Window, Review Status, Date From, and Verified-Only toggle.
- Explicit **Explainable Clustering Rationale** showing exact grouping attributes plus direct **Inspect in 3D** deep link.

### 3. Vulnerable Road User (VRU) Intelligence (`/vru-intelligence`)
- Dedicated breakdown across `person`, `motorcycle`, `scooter`, `bicycle`, and `auto_rickshaw`.
- Tracks pedestrian crossing encounters, two-wheeler vs turning-vehicle conflicts, cyclist & auto-rickshaw counts, mean track continuity %, occlusion-flagged events, and explicit uncertainty warnings for detections below `55%` confidence.

### 4. Validation Lab (`/validation-lab`)
- Strict ground-truth computation (`src/engine/validationLab.ts`):
  - **Precision** $= \text{TP} / (\text{TP} + \text{FP})$
  - **Recall** $= \text{TP} / (\text{TP} + \text{FN})$
  - **F1 Score** $= \frac{2 \times \text{Precision} \times \text{Recall}}{\text{Precision} + \text{Recall}}$
  - **False-Positive Rate** $= \text{FP} / (\text{TP} + \text{FP})$
- `Pending review` and `Uncertain` events are tracked separately and never counted as accuracy. If labelled sample size $N = 0$, the UI displays `Insufficient GT` rather than fabricating percentages.
- Supports human-logged **Missed Events (`FN`)** persisted in SQLite, per-class and per-lighting condition tables, sample count $N$ next to every metric, and CSV / JSON report exports.

### 5. Road Safety Intervention Engine (`/recommendations`) & Safety Simulator (`/improvement-lab`)
- Intervention recommendations cite linked Conflict Fingerprints, video timestamps, measurement limitations, and an explicit **Expert Engineering Review Required · Decision Support Only** boundary.
- Before-and-After Safety Simulator combines **3D View** + **2D Schematic View**, 8 engineering interventions, and interactive custom layout editing (Add Crosswalk, Lane Divider, Turning Curb, Speed Table) that recalculates simulated trajectories—clearly marked `SIMULATED` and never claiming unvalidated crash reduction guarantees.

### 6. Preserved Operations Modules
- Command Centre (`/command-centre`), Incident Lifecycle (`/incidents`), Field Inspections & Maintenance (`/inspections`, `/maintenance`), Road Damage Detection (`/road-damage`), Traffic Intelligence (`/traffic-intelligence`), Multi-Organisation RBAC (`/organisation`), Reports (`/reports`), and System Health & Local Backup/Restore (`/system-health`).
