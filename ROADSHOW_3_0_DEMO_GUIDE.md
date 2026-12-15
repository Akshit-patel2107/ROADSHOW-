# ROADSHOW 3.0 — IIT Madras Hackathon Demo Guide (2-Minute Judge Pitch)

**Title:** ROADSHOW 3.0 — *SEE THE RISK BEFORE THE CRASH.*  
**Team:** Akshit Patel & Shrey Patel  

---

## Pre-Demo Launch Checklist
1. Open terminal in `ROADSHOW--main` (or launch via VS Code `Start Live ROADSHOW Server` task).
2. Confirm Express + SQLite backend is serving on `http://localhost:3000` (and CV Worker on `http://localhost:8000` if demonstrating live video upload).
3. Open browser -> Enter **Demo Mode** (or sign in to your local SQLite account with real uploaded footage).

---

## 2-Minute Judge Walkthrough Script

### 0:00 – 0:25 | The Problem & Identity
> "Every year, cities wait for fatal crashes before fixing dangerous junctions because 99% of near-misses never enter police reports—and naive YOLO detectors confuse two overlapping cars passing closely for an accident.  
> We built **ROADSHOW 3.0 — SEE THE RISK BEFORE THE CRASH.** It turns existing CCTV or dashcam footage into multi-stage verified conflict intelligence and spatial **3D Conflict Fingerprints**."

### 0:25 – 0:55 | Signature Feature: 3D Conflict Visualisation (`/3d-conflicts`)
1. Open **3D Road Visualisation** (`/3d-conflicts`).
2. Point out the clean Three.js intersection digital twin and **bidirectional synchronization**:
   - Click a `#CF-001` beacon (Red = High Review Priority, Amber = Medium, Teal = Informational, Grey = Uncertain).
   - The synchronized original `<video>` seeks automatically to that exact conflict timestamp, and tracked 3D road users animate along their paths.
3. Click **Single Road Photo** / **Upload Road Photo(s)** or toggle **Assisted Geometry Editor**: show side-by-side original photo comparison, structural orientation estimation, custom crosswalk/divider placement, and honest *"Approximate visual reconstruction — uncalibrated"* disclosure.

### 0:55 – 1:25 | Conflict Fingerprints & VRU Intelligence (`/fingerprints`, `/vru-intelligence`)
1. Open **Conflict Fingerprints** (`/fingerprints`): filter by time window/road-user/category and highlight **Explainable Clustering** (showing exact shared location + time window + conflict pair + zone).
2. Open **Vulnerable Road Users** (`/vru-intelligence`): show dedicated tracking of pedestrians, two-wheelers, cyclists, and auto-rickshaws, including occlusion continuity metrics and explicit uncertainty warnings below 55% confidence.

### 1:25 – 1:50 | Credibility & Engineering Simulation (`/validation-lab`, `/improvement-lab`)
1. Open **Validation Lab** (`/validation-lab`): show real AI vs Human **Precision, Recall, F1, False-Positive Rate** with sample count `N` beside every metric, human-logged Missed Events (`FN`), and one-click CSV/JSON export. Emphasize: zero fake metrics.
2. Open **Safety Simulator** (`/improvement-lab`): toggle **3D View**, add a **Crosswalk** or **Lane Divider**, show deflected `SIMULATED` paths, and explain *"Before concrete is poured, traffic engineers inspect conflict reduction geometry clearly labelled as simulation."*

### 1:50 – 2:00 | Close
> "ROADSHOW 3.0 preserves full end-to-end operations—from YOLOv8 + ByteTrack + RDD2022 road damage detection to SQLite persistence, incident workflows, and engineer-reviewed recommendations. Thank you!"
