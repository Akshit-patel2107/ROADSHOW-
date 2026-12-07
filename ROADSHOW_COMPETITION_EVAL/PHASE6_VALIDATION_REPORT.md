# ROADSHOW — Phase 6 Operations, Command Centre & Authority Workflow Validation Report

**Branch:** `phase6/operations-command-centre` (branched from verified Phases 1–5 commit `69a1660`)  
**Completion Date:** 2026-12-07

---

## 1. Architecture Diagram

```mermaid
flowchart TD
    UI["React 19 + Vite UI<br/>CommandCentre / Incidents / Inspections / Org / Map / Health / Reports"] --> API["Express API Gateway (:3000)<br/>server.ts + workspaceRoutes + phase6Routes"]
    API --> AUTH["Local Scrypt + MediaToken + OrgRBAC<br/>6 Roles + Cross-Org Boundary Checks"]
    API --> DB["SQLite WAL DB (Migrations v1-v5)<br/>organisations, org_memberships, video_sources,<br/>incidents, incident_history, inspection_tasks,<br/>inspection_records, operational_reports, audit_logs, notifications"]
    API --> FS["ROADSHADOW_DATA Storage<br/>originals, processed, evidence/screenshots (insp_*.jpg)"]
    API --> CV["Python FastAPI CV Worker (:8000)<br/>YOLOv8n + ByteTrack + RDD2022 + Traffic Intel"]
    API --> PROBE["Real TCP Stream Probe (3000ms)<br/>Honest RTSP status + SSRF block"]
```

---

## 2. Existing Components Reused
- **SQLite WAL database (`src/server/sqliteDb.ts`)** with Migrations 1–4 (`users`, `projects`, `locations`, `cameras`, `videos`, `conflict_events`, `road_defects`, `traffic_analytics`, `risk_assessments`, `notifications`, `audit_logs`, `reports`, `backups_history`).
- **Confined local storage (`src/server/localStorageManager.ts`)** under `ROADSHADOW_DATA/evidence/screenshots/` with `requireAuthOrMediaToken` access checks.
- **Mapping engine (`leaflet` v1.9.4)** inside `src/pages/RiskMapPage.tsx`.
- **RBAC + SSRF guards (`src/engine/validation.ts`, `server.ts`)** plus Python YOLOv8 + ByteTrack + RDD2022 CV worker (`cv_worker/`).

---

## 3. New Files Created & Modified
- **Created:**
  - `src/server/phase6Store.ts` (Migration v5 DDL, multi-org CRUD, Command Centre aggregation, incident/inspection state machines, notifications dedup + escalation sweep, operational metrics)
  - `src/server/phase6Routes.ts` (Permission-enforced `/api/phase6/*` REST router & multipart field photo handler)
  - `src/server/phase6.test.ts` (Tests 1–7 full HTTP + SQLite integration suite)
  - `src/pages/CommandCentrePage.tsx`, `src/pages/IncidentsPage.tsx`, `src/pages/InspectionsMaintenancePage.tsx`, `src/pages/OrganisationPage.tsx`
  - `ROADSHOW_COMPETITION_EVAL/PHASE6_DEPENDENCY_MAP.md`, `ROADSHOW_COMPETITION_EVAL/PHASE6_VALIDATION_REPORT.md`
- **Modified:**
  - `src/types/roadshadow.ts`, `src/engine/validation.ts`, `src/server/sqliteDb.ts`, `src/server/workspaceRoutes.ts`, `server.ts`
  - `src/pages/RiskMapPage.tsx`, `src/pages/LiveAnalysisPage.tsx`, `src/pages/ReportsPage.tsx`, `src/pages/NotificationsPage.tsx`, `src/pages/SystemHealthPage.tsx`
  - `src/components/ui/Navigation.tsx`, `src/App.tsx`, `package.json`

---

## 4. Database Changes (Migration v5)
Added `organisations`, `org_memberships`, `video_sources`, `incidents`, `incident_history`, `inspection_tasks`, `inspection_records`, `operational_reports`, and extended `notifications` (`org_id, category, priority, dedup_key, related_type, related_id, escalated`) and `audit_logs` (`org_id, metadata_json`).

---

## 5. API Endpoints Created or Modified
- `GET /api/phase6/command-centre` (overview metrics, unified chronological feed, org audit activity)
- `GET /api/phase6/sources`, `POST /api/phase6/sources`, `POST /api/phase6/sources/:sourceId/probe`
- `GET /api/phase6/incidents`, `GET /api/phase6/incidents/:incidentId`, `POST /api/phase6/incidents`, `PATCH /api/phase6/incidents/:incidentId`
- `GET /api/phase6/inspections`, `GET /api/phase6/inspections/:taskId`, `POST /api/phase6/inspections`, `PATCH /api/phase6/inspections/:taskId`, `POST /api/phase6/inspections/:taskId/findings`
- `GET /api/phase6/orgs/me`, `POST /api/phase6/orgs`, `PATCH /api/phase6/orgs/me/settings`, `POST /api/phase6/org/members`, `PATCH /api/phase6/org/members/:uid`
- `GET /api/phase6/reports`, `POST /api/phase6/reports`
- `POST /api/phase6/notifications/escalate`, `GET /api/phase6/system-health`
- Modified `workspaceRoutes.ts`: auth payloads expose `orgId`/`orgRole`/`orgName`, and `/api/evidence/screenshots/:fileName` enforces org verification for `insp_*` photos.

---

## 6. Security, Workflow, Regression & Operational Boundaries
- **Organisation & RBAC:** Supports `SUPER_ADMIN`, `ORGANISATION_ADMIN`, `INCIDENT_REVIEWER`, `FIELD_INSPECTOR`, `ANALYST`, and `VIEWER`, enforced strictly on the backend (`canPerformOrgAction` + `record.org_id === callerOrgId` check).
- **Workflows:**
  - Incidents (`NEW -> UNDER REVIEW -> VERIFIED -> ACTION REQUIRED -> ASSIGNED -> IN PROGRESS -> RESOLVED -> CLOSED`, plus `REJECTED`/`FALSE POSITIVE`) preserve source AI detections untouched and mandate `resolutionNotes` on resolve/close.
  - Inspections (`OPEN -> ASSIGNED -> ACCEPTED -> IN PROGRESS -> INSPECTION COMPLETED -> REPAIR REQUIRED -> REPAIR IN PROGRESS -> RESOLVED -> CLOSED`, plus `REJECTED`/`CANCELLED`) restrict final `CLOSED` approval to `INCIDENT_REVIEWER`/`ORGANISATION_ADMIN`/`SUPER_ADMIN`.
- **Video Source & Live Monitoring Limits:** Supports `Uploaded video`, `Uploaded image`, `Dashcam / mobile survey`, `Authorised CCTV stream`, and `RTSP stream` config + real TCP probe (`DISCONNECTED`/`UNAVAILABLE`), never fabricating fake live CCTV streams or silent stale frames (`cv_worker` processes uploaded/batch files; live continuous RTSP decoder relay stays explicitly `BLOCKED` / `UNAVAILABLE`).
- **Notifications & External Providers:** In-app deduped notifications + configurable SLA overdue escalation work locally; external Email/SMS gateways remain unconfigured (`emailDeliveryConfigured: false`) unless real provider credentials are configured.
- **Required Environment Variables & Deployment:** `PORT=3000`, `CV_WORKER_URL=http://127.0.0.1:8000`, optional `ROADSHADOW_DATA_DIR`, optional `GEMINI_API_KEY`; requires Node 22+ (`node:sqlite` + Express + Vite) and Python 3.10+ (`cv_worker/.venv`).

---

## 7. Feature Verification Register

| Module | Implemented | Tested | Validated | Blocked / Limitations |
|---|---|---|---|---|
| Command Centre | Yes | Yes | N/A (Operational UI) | Read-only demo state until signed in |
| Event Feed | Yes | Yes | N/A | Aggregates up to 150 recent matching events per query |
| Video Source Management | Yes | Yes | N/A | SSRF blocks internal/private IPs; batch upload active |
| Live Monitoring | Partial (Probe & Health) | Yes | N/A | Continuous RTSP frame relay worker **BLOCKED / NOT PROVISIONED** (honestly shows `DISCONNECTED` / `UNAVAILABLE`) |
| Incident Management | Yes | Yes | N/A | Duplicate open incidents prevented per `sourceEventId` |
| Incident Verification | Yes | Yes | N/A | Distinct from AI confidence; requires authorised role |
| Inspection Management | Yes | Yes | N/A | Final `CLOSED` state blocked for field inspectors pending reviewer/admin approval |
| Maintenance Tracking | Yes | Yes | N/A | Requires reviewer verification before marking repaired/closed |
| Organisation Management | Yes | Yes | N/A | `SUPER_ADMIN` required to provision additional top-level org tenants |
| Role-Based Access | Yes | Yes | Yes (HTTP 403 matrix tested) | 6 operational roles enforced server-side |
| Notifications | Yes | Yes | N/A | External Email/SMS dispatch **BLOCKED** (no SMTP/SMS gateway configured; in-app dedup + SLA escalation verified) |
| Geographic Map | Yes | Yes | N/A | Valid non-zero coordinates only; unlocated records explicitly omitted and listed separately |
| Operational Reports | Yes | Yes | Yes (DB metrics + exclusions verified) | Measures response timestamps, not epidemiological crash reduction |
| System Health | Yes | Yes | Yes (Admin `/api/phase6/system-health`) | Restricted to `ADMINISTRATOR` / `ORGANISATION_ADMIN` / `SUPER_ADMIN` |
