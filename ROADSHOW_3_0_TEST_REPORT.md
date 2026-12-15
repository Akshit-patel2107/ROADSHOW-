# ROADSHOW 3.0 — Verification & Test Report

**Product:** ROADSHOW 3.0 (*SEE THE RISK BEFORE THE CRASH.*)  
**Team:** Akshit Patel & Shrey Patel  

---

## 1. Automated Verification Summary

Every suite below executed cleanly after the final code edit, with zero skipped or relaxed assertions:

| Verification Check | Command | Outcome | Measured Result |
| :--- | :--- | :--- | :--- |
| **TypeScript Static Check** | `npm run lint` (`tsc --noEmit`) | **PASS** | `0` compiler errors across all frontend & backend modules |
| **Node.js Engine & Persistence Suite** | `npm test` (`tsx --test ...`) | **PASS** | **`65 / 65` tests passed**, `0` failed, `0` skipped (`11,394ms`) |
| **Production Bundle Build** | `npm run build` (`vite build`) | **PASS** | `2,997` modules transformed, built cleanly in `1.66s` |
| **Python CV Worker Suite** | `cv_worker/.venv/Scripts/python.exe -m unittest discover -s cv_worker -p "*test*.py"` | **PASS** | **`15 / 15` tests passed** (`0.391s`) |

---

## 2. New ROADSHOW 3.0 Test Coverage (`65` Total Node Tests)

### Unit Engine Tests (`src/engine/roadshow3.test.ts` — 6 test cases)
1. `analyzeRoadPhotoPixels`: Verifies deterministic asphalt tonal coverage and directional edge analysis for corridor topology detection.
2. `buildConflict3DPoints`: Verifies `#CF-001` identifier ordering, restrained priority tiers (`high`, `medium`, `informational`, `uncertain`), uncalibrated projection flagging, and exclusion of `False positive` events.
3. `interpolateRoadUsersAtTime`: Verifies bidirectional video timestamp scrubbing interpolates 3D road-user positions smoothly along stored tracks.
4. `buildSimulatedProposedTrajectories`: Verifies Before-and-After proposed crosswalks and dividers deflect modelled trajectories cleanly under `SIMULATED` state.
5. `Validation Lab (computeValidationMetrics & exportValidationReportCsv)`: Verifies exact `TP / FP / FN` Precision (`50%`), Recall (`50%`), F1 (`50%`), FPR (`50%`), strict exclusion of `Pending review` and `Uncertain` events from accuracy denominators, `null` return (`Insufficient GT`) when no ground truth exists, and CSV export generation.
6. `analyzeVruIntelligence & buildFingerprintExplainabilityNote`: Verifies Vulnerable Road User aggregation (`person`, `motorcycle`, `auto_rickshaw`), occlusion/low-confidence flagging, and explainable fingerprint cluster rationale.

### Backend Migration v6 & Restart Survival (`src/server/phase8Roadshow3.test.ts` — 1 integration suite)
- Provisions temporary SQLite WAL database -> executes Migration v6 (`road_3d_scenes` and `missed_events` tables) -> registers authenticated local users -> creates 3D scene via `POST /api/workspace/3d-scenes` and logs a missed event via `POST /api/workspace/missed-events` -> cleanly shuts down and restarts Express + SQLite against disk -> confirms full state restoration across `/api/workspace/bootstrap`, `/api/workspace/3d-scenes`, `/api/workspace/missed-events`, and clean `DELETE` enforcement.
