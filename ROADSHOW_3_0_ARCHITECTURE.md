# ROADSHOW 3.0 — System Architecture

**Product:** ROADSHOW 3.0 — Advanced Road Safety Intelligence Platform  
**Tagline:** *SEE THE RISK BEFORE THE CRASH.*  
**Team:** Akshit Patel & Shrey Patel  
**Track:** IIT Madras Hackathon | National-Level Competition Build  

---

## 1. End-to-End Architecture

```
Browser UI (React 19 + Vite 8 + Tailwind CSS 4 + Three.js WebGL)
   │  ├── Authentication (Local scrypt SQLite Sessions / Optional Firebase / Demo Role Mode)
   │  ├── 3D Conflict Visualisation & Photo-to-3D Studio (/3d-conflicts)
   │  ├── Conflict Fingerprints (/fingerprints)
   │  ├── Vulnerable Road User Intelligence (/vru-intelligence)
   │  ├── Validation Lab (/validation-lab)
   │  ├── Before-and-After Safety Simulator (/improvement-lab)
   │  ├── Intervention Engine (/recommendations)
   │  └── Command Centre, Incidents, Inspections, Maintenance, Reports
   │
   ▼  HTTP/REST + Signed HMAC Media Tokens (/api/...)
Express API Server (Node.js + TypeScript, Port 3000)
   │  ├── workspaceRoutes.ts  (Auth, Projects, Videos, Events, 3D Scenes, Missed Events, Reports)
   │  ├── phase6Routes.ts     (Command Centre, Incidents, Field Inspections, Organisations, Audit)
   │  ├── SQLite WAL Database (roadshadow.db — Schema Migrations v1–v6)
   │  └── Local Object Storage (ROADSHADOW_DATA/videos, evidence, reports, backups)
   │
   ▼  Subprocess / FastAPI Bridge (Port 8000)
Python Computer Vision Worker (cv_worker/)
   ├── YOLOv8n Multi-Class Detection + ByteTrack / BoT-SORT Tracking
   ├── Multi-Stage Bounding-Box Collision Verification Engine (TTC / PET / Velocity / Motion Fusion)
   ├── RDD2022 Road Damage Classifier (Longitudinal/Transverse/Alligator Cracks, Potholes)
   └── Traffic Density, Queue & Wrong-Way Directional Analyzer
```

---

## 2. Database Schema Evolution (SQLite WAL — Migration v6)

ROADSHOW 3.0 preserves all v1–v5 operational tables (`users`, `projects`, `locations`, `cameras`, `videos`, `processing_jobs`, `video_analyses`, `conflict_events`, `road_defects`, `traffic_analytics`, `risk_assessments`, `incidents`, `inspection_tasks`, `inspection_findings`, `organisations`, `audit_logs`, `reports`) and adds Migration v6 in `src/server/sqliteDb.ts`:

| Table | Purpose | Key Columns |
| :--- | :--- | :--- |
| `road_3d_scenes` | Persists Photo-to-3D and Video-to-3D intersection configurations and manually edited layout elements | `id`, `project_id`, `video_id`, `owner_id`, `input_type`, `reliability`, `topology`, `payload_json`, `updated_at` |
| `missed_events` | Persists human-logged False Negatives (`FN`) in Validation Lab across server restarts | `id`, `project_id`, `video_id`, `timestamp_sec`, `road_users_json`, `conflict_type`, `lighting_condition`, `logged_by_uid`, `created_at` |

---

## 3. Spatial Projection & Synchronization Pipeline

1. **Image-Space & Calibrated Ground-Plane Projection (`src/engine/road3dScene.ts`)**:
   - When 4-point camera homography calibration (`calibration.valid && calibration.mode === 'calibrated'`) exists, tracks and conflicts project via calibrated scene meters.
   - Without calibration, image-plane `[0..1]` coordinates map deterministically to approximate 3D scene offsets (`[-sceneWidthM*0.45 .. +sceneWidthM*0.45]`) and display explicit `Approximate visual reconstruction — uncalibrated` disclosures.
2. **Bidirectional Synchronisation (`src/pages/Conflict3DPage.tsx`)**:
   - Clicking any `#CF-xxx` beacon triggers Three.js raycasting, seeks the synchronized HTML5 `<video>` element to `event.timestampSec`, and opens the detailed evidence card.
   - Scrubbing or playing the `<video>` fires `interpolateRoadUsersAtTime()` to update animated 3D road-user positions and highlights active `#CF-xxx` points within `±0.75s`.
3. **Photo-to-3D Road Reconstruction (`analyzeRoadPhotoPixels`)**:
   - Extracts lower-ROI asphalt luminance/chroma coverage and horizontal vs vertical Sobel-like edge density to infer road corridor orientation and intersection topology, while preserving side-by-side original photo comparison and assisted boundary/lane/crosswalk editing.

---

## 4. Unified One-Click Orchestration Pipeline (`pipelineOrchestrator.ts` & `server.ts`)

Clicking **`ANALYSE VIDEO`** on `/upload` triggers an automated dependency-ordered backend pipeline (`finalizeUnifiedPipelineArtifacts` on job completion):
1. Video upload validation & FFmpeg metadata probe -> SHA-256 deduplication.
2. AI Object Detection & Multi-Object Tracking (`YOLOv8n + ByteTrack` or Multimodal Gemini fallback).
3. Trajectory extraction & 4-stage collision verification (`TTC`, `PET`, closing speed, motion compensation).
4. Recurring Conflict Fingerprint clustering + auto-generated `road_3d_scenes` spatial model (`buildAutoVideoSceneSpec`).
5. Vulnerable Road User (VRU) analytics (`analyzeVruIntelligence`), Risk Insights (`computeRoadRiskAssessment`), and Intervention recommendations (`generateSmartSafetyRecommendations`).
6. Automatic Safety Report generation (`buildAutoSafetyReportPayload`) saved directly to SQLite `reports` + JSON artifact storage, plus live 12-module status reporting (`derivePipelineModuleStatuses`) and unified lookup via `GET /api/workspace/pipeline-summary/:videoId`.

