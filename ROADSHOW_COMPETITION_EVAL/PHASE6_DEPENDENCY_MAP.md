# ROADSHOW Phase 6 — Codebase Inspection & Dependency Map

**Audit Branch:** `phase6/operations-command-centre` (branched from verified Phases 1–5 commit `69a1660`)

## Existing Modules Verified & Reused

| Subsystem | Existing File(s) | Current Verified Capability | Phase 6 Extension Strategy |
|---|---|---|---|
| Database Engine | `src/server/sqliteDb.ts` | WAL-mode `node:sqlite`, Migrations 1–4 (`users`, `projects`, `locations`, `cameras`, `videos`, `conflict_events`, `road_defects`, `traffic_analytics`, `risk_assessments`, `notifications`, `audit_logs`, `reports`) | Add Migration v5: `organisations`, `org_memberships`, `video_sources`, `incidents`, `incident_history`, `inspection_tasks`, `inspection_records`, `operational_reports`, plus org/priority/dedup columns on `notifications` & `audit_logs`. Zero duplicate databases. |
| Auth & Roles | `server.ts`, `src/server/workspaceRoutes.ts`, `src/engine/validation.ts` | Local scrypt + session bearer tokens, media tokens, `ADMINISTRATOR`/`ANALYST`/`VIEWER` RBAC, SSRF checks | Add fine-grained `OrgRole` (`SUPER_ADMIN`, `ORGANISATION_ADMIN`, `INCIDENT_REVIEWER`, `FIELD_INSPECTOR`, `ANALYST`, `VIEWER`), strict `org_id` tenant boundary checks on all Phase 6 endpoints, and legacy compatibility mapping. |
| Storage | `src/server/localStorageManager.ts` | Confined directory structure under `ROADSHADOW_DATA/`, path traversal guards | Reuse `evidence/screenshots` for inspection before/during/repair photos with filename prefix `insp_<taskId>_...` + auth/org ownership verification. |
| Mapping | `src/pages/RiskMapPage.tsx` (`leaflet` v1.9.4) | Interactive OSM Leaflet map with risk filters & clusters | Extend with multi-layer Phase 6 markers (Incidents, Road Defects, Inspection Tasks, Congestion, Risk Index, Video Sources), strict valid-GPS-only guard, and linked evidence actions. |
| Video Sources / RTSP | `src/pages/LiveAnalysisPage.tsx`, `src/pages/CamerasPage.tsx`, `server.ts` | RTSP config validation & SSRF block, honest `Not connected` state | Add persistent `video_sources` registry + server-side real TCP/RTSP probe (with timeout/backoff state), clearly marking unavailable streams without faking video feeds. |
| Reporting & Export | `src/pages/ReportsPage.tsx`, `src/engine/videoIntelligencePdf.ts` | `jsPDF` + CSV + JSON report creation & artifacts | Add Phase 6 Operational & Authority Reports with real review/assignment/completion metrics, filter snapshots, limitations disclosures, and CSV/JSON/PDF export. |
| System Health | `src/pages/SystemHealthPage.tsx`, `/api/system/health` | Disk telemetry, SQLite integrity, queue summary, CV worker probe, backups | Upgrade admin diagnostics with active/failed job breakdown, source connection counts, model weights health, and sanitised error view. |
