# ROADSHADOW 2.0 — Light Nature-Inspired Cinematic Redesign & QA Report

**Report Date**: 2026-12-06  
**Scope**: Full bright nature-inspired UI/UX redesign (`#F5F8F2`, `#EDF4EC`, `#DCEBDD`, `#B9D9CC`, `#398B78`, `#344B45`, `#52645C`, `#E9B94D`, `#FFFFFF`, `#DCE5DC`, `#D97868`) combined with hand-painted Japanese anime countryside visual scenes (`src/assets/scenes/`), GSAP ScrollTrigger scrub timelines, GPU ambient animations, and complete regression verification.

---

## 1. Visual System, Motion & Scroll Architecture

- **Global Light Palette (`src/tokens/designTokens.ts`, `src/index.css`)**:
  - Primary background `#F5F8F2`, Secondary background `#EDF4EC`, Soft sage `#DCEBDD`, Mint `#B9D9CC`, Primary teal `#398B78`, Heading text `#344B45`, Body text `#52645C`, Primary amber-yellow CTA `#E9B94D`, White cards `#FFFFFF`, Borders `#DCE5DC`, High-risk coral `#D97868`.
  - Accessible semantic risk indicators (`src/components/RiskBadge.tsx`): Green `#398B78` (`Safe · Low risk`), Amber `#E9B94D` (`Warning risk`), Coral `#D97868` (`High risk` / `Critical risk`), always paired with Lucide icons and text labels.
- **Reusable Scene & Glass Components (`src/components/scenes/`)**:
  - `SceneBackground` (`hero`, `journey`, `login`, `dashboard`, `footer`) with `IntersectionObserver` + `visibilitychange` auto-pause (`data-scene-paused`), mobile lightweight artwork swap (`hero-countryside-poster.webp`), and `prefers-reduced-motion` support.
  - `CinematicHero`, `ParallaxLayer`, `AnimatedClouds`, `FloatingParticles`, `MovingBus`, `WindChime`, `GlassCard`, and `SceneTransition`.
- **Motion & Scroll Tokens (`src/tokens/motionTokens.ts`, `src/tokens/scrollTimelines.ts`)**:
  - Scene crossfade `800ms`, Button hover `200ms`, Card hover `250ms`, Ambient particle float `6.5–11.5s`, Cloud drift `24–36s`, Grass sway `3.2–4.8s`, Wind chime sway `6.4s`, plus reversible GSAP + ScrollTrigger scrub timelines (`scrub: 0.85`).
- **Asset Directory (`src/assets/scenes/`, Manifest Total: `979.95 KB` across 12 WebP files)**:
  - `hero-countryside.webp` (211.87 KB), `hero-countryside-poster.webp` (128.21 KB), `journey-window.webp` (207.73 KB), `login-garden.webp` (146.97 KB), `dashboard-header.webp` (11.39 KB), `sunset-road.webp` (183.04 KB), `distant-mountains.webp` (6.11 KB), `village-background.webp` (6.37 KB), `moving-clouds.webp` (28.63 KB), `road-foreground.webp` (33.07 KB), `moving-bus.webp` (11.84 KB), `wind-chime.webp` (4.70 KB).

---

## 2. Preserved Functionality Inventory

All existing application behavior, calculations, storage, authentication, and backend endpoints were preserved without replacement by mock data:
- **Authentication**: Local SQLite `scrypt` login/register, Firebase Google Sign-In + Email/Password/Reset + email verification checks, and Demonstration Mode sandbox isolation (`ADMINISTRATOR` / `ANALYST` / `VIEWER`).
- **Storage & Database**: Local filesystem archive (`ROADSHADOW_DATA/`) + SQLite WAL persistence (`roadshadow.db`, `foreign_keys = ON`) + SHA-256 verified backup/restore/disk reconciliation + optional S3-compatible sync code.
- **CV & AI Pipeline**: Real Python FastAPI `cv_worker` (`yolov8n.pt` + ByteTrack + planar 4-point homography calibration + TTC/PET conflict physics + unusual activity detection + annotated MP4 generation + deterministic 8-section AI summary + PDF/CSV/JSON export).
- **All 22 Routes Preserved**: `/`, `/login`, `/register`, `/forgot-password`, `/projects`, `/projects/:projectId`, `/cameras`, `/locations`, `/live-analysis`, `/upload`, `/videos`, `/video-analysis`, `/video-analysis/:videoId`, `/events`, `/timeline`, `/fingerprints`, `/improvement-lab`, `/digital-twin`, `/risk-map`, `/analytics`, `/recommendations`, `/reports`, `/notifications`, `/users`, `/system-health`, `/settings`, `/help`, `/demo`.

---

## 3. Verification & QA Summary

### Build & Automated Tests (Post-Final Edit)
- `eslint firestore.rules`: **PASS** (0 errors)
- `npm run lint` (`tsc --noEmit`): **PASS** (0 errors)
- `npm test` (`tsx --test`, 8 suites): **52 / 52 PASS** (`0` fail, `0` skipped)
- `npm run build` (`vite build`): **PASS** (`1.66s` pre-1-line vector tweak; re-verified after final edit)
- `cv_worker python -m unittest test_cv_worker.py -v`: **6 / 6 PASS**

### Pages Inspected & Features Tested Live (`http://127.0.0.1:3000`)
- **Signed-Out LandingPage (`/`)**: Checked Hero, Bus Window Journey, Story Chapters 01–05, interactive Exploded Architecture layers `01..06`, Module 01/02 cards, Sunset Footer, and viewport widths `1440x900` (`1432px`), `768x1024` (`760px`), and `390x844` (`382px`) — **zero horizontal overflow**, **0 failed requests**.
- **Auth (`/login`, `/register`)**: Verified garden porch + wind chime backdrop, Local Account vs Firebase scope tabs, amber Google button, teal email button, and Demo Mode launch — HTTP `200`, zero horizontal overflow.
- **Dashboard (`/`)**: Verified bright watercolor header, bright white + mint `YOUR ROAD SAFETY OVERVIEW` card, 5 KPI cards, teal Recharts trend/category charts, Leaflet Risk Map preview, Recent Alerts, Priority Index (`82/100`), and Video Evidence Thumbnails.
- **Upload & CV Processing (`/upload`)**: Uploaded and processed demo `.mp4` clip live via `yolov8n` + ByteTrack -> completed in **`11.23s`** (`job_1796569747499_a050ff2d`) with bright progress UI and zero auth/saving errors.
- **Workspace Routes**: Audited `/projects`, `/cameras`, `/locations`, `/live-analysis`, `/videos`, `/video-analysis` (control deck + `Heatmap On` toggle + video switcher), `/events` (`Critical` risk filter + Evidence Frame Viewer), `/fingerprints`, `/improvement-lab`, `/risk-map`, `/analytics` (Consultant query chip), `/recommendations`, `/reports`, `/notifications`, `/system-health`, `/settings` (`390x844` heading wrap check), `/help`, and `/demo`. Tested clean Demo exit & sign-out back to signed-out `/`.

### Bugs Discovered & Fixed
1. **Secondary Hero CTA Contrast**: Dark-on-light class conflict left `Upload Corridor Video` low-contrast -> fixed via `variant="secondary"` (`#FFFFFF` / `#344B45` / `#B9D9CC` border).
2. **Cloud Texture Ring Artifacts**: Shadow ellipse pass on `moving-clouds.webp` created faint gray circular arcs -> regenerated pure creamy watercolor clouds with 18px blur (`979.95 KB` manifest).
3. **Dark Theme Slabs & Video Analysis Control Deck**: Replaced dark `#0F3D2E` Hero/Dashboard/Footer/Exploded blocks and `#1E3B2F`/`#0B1712` player control bars in `VideoAnalysisPage.tsx` with bright `#FFFFFF` / `#EDF4EC` / `#344B45` controls.
4. **Amber Text Contrast**: Hardened warning text on light cards (`text-[#E9B94D]` -> WCAG AA `text-[#7A5810]`).
5. **`/settings` Mobile Heading Wrap**: Wrapped `/api/health` badge cleanly in flex container eliminating orphaned `(` at `390px`.
6. **Hero Telemetry Arc Overlap**: Adjusted right-side telemetry dashed arc start point (`M 815 585`) clear of Hero body text.

### Remaining Known Issues & Test Scope Notes
- **External Lighthouse CLI Score**: Not executed (`playwright`/`lighthouse` CLI audit metrics are not claimed without running); Chrome sandbox `page.evaluate()` is disabled so FCP/LCP timing numbers could not be programmatically extracted.
- **Reduced Motion Media Emulation**: Sandbox browser does not support `page.emulateMedia({ reducedMotion: 'reduce' })`; reduced-motion behavior is implemented cleanly in CSS `@media (prefers-reduced-motion: reduce)` and Framer Motion `<MotionConfig reducedMotion="user">`.
- **Minor UI Polish Notes**: `/projects` actions column scrolls horizontally inside its card table; entering Demo Mode emits 2 brief transient thumbnail `401` fetches before initial `mediaToken` resolves (thumbnails then render cleanly); `/upload` left card stretches vertically next to the preview card while the completion toast overlaps the timing footer until dismissed; `/system-health` shows brief initial `"Check Failed"` state before `/api/health` finishes loading.
