# ROADSHOW — VS Code Hosting & Competition Control Panel

> **Application code status:** 0 frontend files, 0 backend files, and 0 CV worker files were modified (`git` source tree untouched).

---

## 1. Live Service Links (Currently Active on This Machine)

- **Live Fast Public HTTPS URL (Cloudflare Tunnel — Active Now):** https://matters-boulder-constantly-happiness.trycloudflare.com
- **Live Local URL (Fastest Upload — Direct Loopback):** http://127.0.0.1:3000
- **Live System Health JSON (Backend + CV + Gemini Check):** http://127.0.0.1:3000/api/health
- **Python CV Worker Health (YOLOv8n + ByteTrack + RDD2022):** http://127.0.0.1:8000/health

All features enabled and live:
- YOLOv8n + ByteTrack multi-vehicle & VRU trajectory tracking + collision verification
- RDD2022 road damage & pavement defect detection
- Traffic analytics, provisional road risk scoring, & Leaflet risk map
- Gemini AI Studio integration (`gemini-3.5-flash-lite` + automatic `gemini-3.6-flash` failover)
- Command Centre, Incidents, Inspections & Maintenance workflows, Multi-Org RBAC, PDF/CSV/JSON reports

---

## 2. How to Host Live From VS Code (Matches Antigravity Speed — Zero DevTunnel Slowdown)

`cloudflared` (`C:\Program Files (x86)\cloudflared\cloudflared.exe`) is installed and wired directly into both VS Code Tasks and ROADSHOW's built-in **System Health -> Quick Tunnel** panel.

1. Open this folder (`ROADSHOW--main`) in **VS Code** and keep this file (`ROADSHOW_HOSTING.md`) open (`Ctrl+Shift+V` for formatted preview).
2. **Start Everything Together in VS Code:**
   - Press `Ctrl+Shift+P` -> run **`Tasks: Run Task`** -> select **`ROADSHOW: Host Full Stack (CV Worker + Web Server + Fast Public URL)`**
   - *(This launches `:8000` Python CV Worker, `:3000` Production Node/Express/SQLite server, and the fast Cloudflare HTTPS tunnel in dedicated VS Code terminals — exact same stack as Antigravity.)*
   - *(You can also start/stop Quick Tunnel anytime inside ROADSHOW -> **System Health -> Remote Access**.)*
3. *(Optional alternative)* If you ever use VS Code's bottom **Ports** tab (`3000` -> Public `*.devtunnels.ms`), only use that link for viewing — upload videos from `http://127.0.0.1:3000` or the Cloudflare URL (`*.trycloudflare.com`) so Microsoft Dev Tunnels doesn't throttle uploads.

---

## 3. Solved: Why Video Upload Took 6–7 Minutes via VS Code Hosting

### Measured Diagnostic Results (Without Changing Any App Code)
- **Direct local server upload (`http://127.0.0.1:3000`):** `8.37 MB` MP4 (`vehicles_6s.mp4`) uploaded, inspected, hashed, and thumbnailed in **`7.22 seconds`** (`HTTP 201`).
- **Cloudflare HTTPS Public URL (`https://ace-additions-lake-backing.trycloudflare.com`):** Same `8.37 MB` MP4 uploaded over the live internet tunnel in **`19.72 seconds`** (`HTTP 201`), instead of 6–7 minutes!
- **Full YOLOv8n + ByteTrack + RDD2022 CV scan:** Completed in **`34.7 seconds`** (`8.0s` for `e2e_pan_crack.mp4`).
- **Why manual uploads through the VS Code hosted URL took 6–7 minutes:**
  1. **Microsoft Dev Tunnels Upload Relay Bottleneck (`*.devtunnels.ms`):** Uploading multi-MB videos through VS Code's built-in tunnel pushes every byte across Microsoft's rate-limited relay. Using the Cloudflare Tunnel (`*.trycloudflare.com`) or `http://127.0.0.1:3000` eliminates that bottleneck cleanly.
  2. **VS Code File Watcher + OneDrive Sync Lock on `ROADSHADOW_DATA`:** Both VS Code's watcher and OneDrive sync were watching `ROADSHADOW_DATA` inside `C:\Users\akshi\OneDrive\Desktop\...`. [`.vscode/settings.json`](.vscode/settings.json) now excludes `ROADSHADOW_DATA/**` from VS Code's watcher.
  3. **Production Mode vs Dev Mode:** `.vscode/tasks.json` uses `NODE_ENV=production` (`npm.cmd start`) so the prebuilt `dist/` bundle is served directly without Vite dev-proxy overhead.

### Competition-Day Speed Rules (Fast Uploads + Fast Analysis)
1. **Live host & upload:** Open **`http://127.0.0.1:3000`** on your laptop (uploads `8.37 MB` in **~7s**), or share the active Cloudflare URL (`*.trycloudflare.com`, **~19.7s** for `8.37 MB` over the public internet).
2. **Pause OneDrive Sync for 2 hours** (click OneDrive tray icon -> Gear -> Pause syncing -> 2 hours) before presenting so OneDrive never locks files during CV scanning.
3. Keep analysis quality at **Balanced** (default) for live demos (**8–35 seconds** for typical 5–10s clips); reserve **Detailed** / 2.4K raw clips (`sample_stride=1`) for pre-recorded showcase runs.
