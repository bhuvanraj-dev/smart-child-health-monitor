# Smart Child Health Monitor — Complete Project Handover

**Generated:** 2026-12-11  
**Project Root:** `C:\Users\Bhuvan Raj M S\Desktop\smart child fever\smart-child-health-monitor-main`  
**Mobile Project:** `C:\Users\Bhuvan Raj M S\Desktop\smart child fever\smart-child-health-monitor-main\mobile`  
**Android Package:** `com.smartchildmonitor.parent`  
**Development Ports:** Backend `127.0.0.1:8001` | Expo Metro `localhost:8081`

---

## A. Project Overview

**Smart Child Health Monitor** is a multi-platform child fever monitoring, alerting, and experimental forecasting system built around a 10-child synthetic circadian temperature benchmark and real-time reading ingestion pipeline. It compares a fixed 38.0 °C threshold detector against a personalized circadian baseline detector (`Normal`, `Watch`, `Fever`), replays or simulates 10 children's data continuously on the backend, streams updates over WebSocket, dispatches Firebase Cloud Messaging (FCM) push notifications, provides experimental 6h/12h/24h fever risk predictions, exposes a multilingual AI assistant (`JARVIS` on web / AI Voice Assistant on mobile), generates downloadable PDF/JSON child reports, and synchronizes home-screen widgets.

### Primary Users
- **Parents / Guardians (`parent` role):** Access only children linked to their user account (`child_1`–`child_10` in development demo mode or explicitly linked IDs in standard accounts).
- **Clinicians (`clinician` role):** Cohort-wide read/monitoring access across all registered children over HTTP and WebSocket (`COHORT_ACCESS_ROLES`).
- **Administrators (`admin` role / `ADMIN_TOKEN`):** Cohort access plus maintenance/reset operations protected by `X-Admin-Token` in production.

### End-to-End Workflow
1. Backend boots FastAPI (`backend/main.py`), validates security configuration (`backend/security.py`), initializes SQLite (`backend/db.py`), loads cohort baseline models (`baseline/models.json`) and simulation rows (`data/children.csv`), and optionally starts `SimulationEngine` (`backend/simulation_engine.py`).
2. `SimulationEngine` steps through historical replay rows and transitions into sequential synthetic generation, persisting readings to SQLite (`live_readings`), evaluating fixed and personalized states, generating Watch/Fever transition alerts (`alerts`), dispatching FCM pushes (`backend/fcm.py`) when enabled and outside cooldown, and broadcasting WebSocket envelopes (`backend/ws.py`).
3. Both the web dashboard (`app/dashboard.html`) and Android React Native app (`mobile/`) connect to the same FastAPI REST and WebSocket endpoints so child selections, readings, alerts, notification settings, predictions, assistant queries, and PDF reports stay backed by one database.

---

## B. Complete Architecture

### 1. Backend Architecture (Python FastAPI + SQLite)
- **`backend/main.py`:** FastAPI application entrypoint, `lifespan` startup/shutdown hooks (`validate_security_config()`, `rate_limiter.reset()`, `ws_manager.reset()`, `db.initialize_db()`, background simulation startup, prediction warmup), `RequestSizeLimitMiddleware` (`1 MiB`), `EnvironmentAwareCORSMiddleware`, `/health`, `/alert`, `/register-token`, `/firebase-messaging-sw.js`, and static dashboard file serving from `app/`.
- **`backend/db.py`:** SQLite persistence (`DATABASE_PATH` env var, default `backend/alerts.db` relative to project root; recommended `/var/data/alerts.db` in production). Stores `users`, `child_profiles`, `parent_child_links`, `live_readings`, `alerts`, `fcm_tokens` (and legacy `tokens`), `notification_logs`, `notification_settings`, `push_cooldowns`, `devices`, and `data_quality_events`. Uses `PRAGMA foreign_keys = ON` and idempotent `CREATE TABLE IF NOT EXISTS` + `_ensure_column` migrations.
- **`backend/security.py`:** Password hashing (`pbkdf2_sha256`, 200,000 iterations), HS256 JWT access/refresh tokens, role authorization (`has_cohort_access` for `admin`/`clinician`), `require_admin` (`X-Admin-Token`), production startup validation (`validate_security_config` checking `JWT_SECRET >= 32` chars, blocking `DEMO_AUTH_ENABLED` and `EXPOSE_RESET_TOKEN`, validating non-localhost HTTPS `ALLOWED_ORIGINS`), proxy header trust (`trust_proxy_headers`), and in-memory single-process `SlidingWindowRateLimiter`.
- **`backend/auth_api.py`:** `/auth/register`, `/auth/login`, `/auth/demo-login` (dev-only; links `child_1`–`child_10`), `/auth/refresh`, `/auth/logout`, `/auth/password-reset/request`, `/auth/password-reset/confirm`, `/auth/me`.
- **`backend/platform_api.py`:** `/api/overview`, `/api/children`, `/api/children/{child_id}`, `/api/children/{child_id}/parents`, `/api/analytics`, `/api/alerts`, `/api/alerts/{id}/acknowledge|resolve`, `/api/devices`, `/api/devices/{id}/heartbeat`, `/api/notifications/tokens`, `/api/notifications/history`, `/api/notifications/settings`, `/api/notifications/demo`, `/api/data-quality`, `/api/widget/summary`.
- **`backend/simulation_engine.py`:** Thread-safe `SimulationEngine` (`RLock`) with background loop and `/api/simulation/*` routes (`status`, `start`, `pause`, `resume`, `stop`, `step`, `reset`, `speed`, `jump`).
- **`backend/live.py`:** Live reading ingestion (`POST /live/readings`), duplicate-within-1-minute checks, per-child online baseline learning (`LIVE_MIN_READINGS=18`, `LIVE_TRAIN_DAYS=3`, saved to `LIVE_MODEL_PATH` / `backend/live_models.json`), transition alerts, and WebSocket emission.
- **`backend/prediction.py`:** Experimental L2-regularized logistic regression + linear ridge trajectory forecast over 6h/12h/24h horizons (`GET /api/predictions`, `GET /api/predictions/{child_id}`). Uses 10 strictly causal features (`dev_now`, `z_now`, `slope_1h`, `slope_3h`, `accel_3h`, `elevated_hours_6h`, `max_dev_6h`, `prior_episode_rate`, `diurnal_sin`, `diurnal_cos`) trained chronologically on Days 8–20 and evaluated on Days 21–30.
- **`backend/assistant.py`:** Grounded multilingual assistant (`en`, `hi`, `kn`, `ta`, `es`, `fr`) under `/api/assistant/*` pulling live DB readings, alerts, and predictions.
- **`backend/reports.py`:** `/api/reports/child/{child_id}/summary` and `/api/reports/child/{child_id}/pdf` (`fpdf2`).
- **`backend/fcm.py`:** Firebase Admin SDK wrapper reading either `FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`; targets Android notification channel `fever-alerts` with `click_action="OPEN_ALERTS"` and APNs default sound.
- **`backend/ws.py`:** `RealtimeManager` (`/ws?token=<jwt>`) enforcing JWT auth, parent vs cohort (`clinician`/`admin`) child subscriptions, duplicate event suppression, and lifecycle `reset()`.

### 2. Website Architecture (`app/`)
- **`app/dashboard.html`**, **`app/monitoring.js`**, **`app/monitoring.css`**, **`app/simulation_ai.js`**, **`app/theme.js`:** Main authenticated monitoring web dashboard with left slide-out hamburger drawer, live 10-child grid, interactive time-range SVG trend charts, simulation controls, fever prediction view, `JARVIS` assistant (`app/icons/jarvis-ai.png`), alert management, push notification controls (`Send Demo Notification to Mobile`), analytics, and PDF preview/download.
- **`app/dashboard.js`**, **`app/dashboard.css`**, **`app/parent.js`**, **`app/parent.css`**, **`app/clinician.js`**, **`app/clinician.css`**, **`app/index.html`:** Original comparison/parent/clinician dashboard views preserved cleanly.
- **`app/firebase-config.js`**, **`app/firebase-messaging-sw.js`**, **`app/manifest.json`:** Web push messaging assets served at root scope (`Service-Worker-Allowed: /`).

### 3. Mobile Architecture (`mobile/`)
- **Runtime:** Expo SDK `~58.1.1` / `^58.1.1`, React `19.3.0`, React Native `0.88.1`, TypeScript `~6.0.3`, New Architecture enabled (`newArchEnabled=true`), Hermes enabled (`hermesEnabled=true`).
- **Root & Navigation:** `mobile/App.tsx` wraps `SafeAreaProvider -> ErrorBoundary -> ThemeProvider -> ThemeAwareErrorBoundary -> AuthProvider -> RootShell -> AppNavigator`. `AppNavigator.tsx` handles auth switching (`LoginScreen`, `RegisterScreen`, `ForgotPasswordScreen`), hamburger `SideDrawer`, `ChildSelectorModal`, deep linking (`childmonitor://`), Android hardware back button, and `attachNotificationListeners`.
- **State & Networking:** `mobile/src/context/AuthContext.tsx` manages session restore (`restoreStartupSession`), 10-child state, selected child persistence (`AsyncStorage`), WS sync (`MobileRealtimeClient` in `mobile/src/services/ws.ts`), push registration, and widget sync (`mobile/src/services/widgetBridge.ts`). `mobile/src/services/api.ts` handles `SecureStore` tokens (`schm_access_token`, `schm_refresh_token`, `schm_user_profile`, `schm_api_url`), `AbortController` timeouts (`15000ms`), and 401 token refresh (`tryRefresh`).
- **Screens (`mobile/src/screens/`):** `HomeScreen.tsx`, `PredictionsScreen.tsx`, `AssistantScreen.tsx`, `AlertsScreen.tsx`, `HistoryScreen.tsx`, `ReportsScreen.tsx`, `ChildProfileScreen.tsx`, `SettingsScreen.tsx`, `UpcomingFeaturesScreen.tsx`, `LoginScreen.tsx`, `RegisterScreen.tsx`, `ForgotPasswordScreen.tsx`.

### 4. Firebase Integration
- **Android Client Config:** `mobile/google-services.json` and `mobile/android/app/google-services.json` are present. `mobile/app.json` sets `"googleServicesFile": "./google-services.json"`. `mobile/android/build.gradle` declares `com.google.gms:google-services:4.4.4`, and `mobile/android/app/build.gradle` applies `com.google.gms.google-services`.
- **Android Push Handling:** `mobile/src/services/notifications.ts` creates channel `fever-alerts` (`AndroidImportance.MAX`), requests `POST_NOTIFICATIONS`, calls `Notifications.getDevicePushTokenAsync()`, registers with `POST /api/notifications/tokens`, handles foreground/tap/cold-launch responses (`OPEN_ALERTS` -> `Alerts` screen), and listens for token refreshes.
- **Backend Dispatch:** `backend/fcm.py` requires `FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS` on the server. **Important:** As of the last `/health` check on `127.0.0.1:8001`, `"push": "disabled"`, meaning Firebase Admin credentials are not yet set in the running backend environment.

### 5. Android & iOS Native Widget Implementation
- **Config Plugin:** `mobile/plugins/withChildHealthWidgets.js` copies Kotlin/XML files from `mobile/widgets/android/` and Swift/Obj-C files from `mobile/widgets/ios/`, registers Glance receivers (`APPWIDGET_UPDATE`) and `ChildWidgetConfigureActivity`, and registers `ChildWidgetBridgePackage` in `MainApplication`.
- **Android Glance Widgets (`mobile/android/app/src/main/java/com/smartchildmonitor/parent/widget/` & `mobile/widgets/android/`):**
  1. `ChildHealthGlanceWidget` (configurable per child via `ChildWidgetConfigureActivity`)
  2. `MainMonitorGlanceWidget` (cohort overview, highest temp, active alerts, highest risk)
  3. `PredictionGlanceWidget` (highest experimental fever risk forecast)
  4. `AssistantShortcutGlanceWidget` (deep links `childmonitor://assistant` and `childmonitor://assistant?autospeak=1`)
  - Background sync runs via WorkManager `WidgetSyncWorker` (15-minute minimum periodic interval) calling `GET /api/widget/summary` with saved URL and token from `SharedPreferences` (`schm_widget_prefs`).
- **iOS WidgetKit (`mobile/widgets/ios/`):** `ChildHealthWidget.swift`, `ChildWidgetBridge.swift`, `ChildWidgetBridge.m`, `ChildHealthWidgetInfo.plist` exist in source, untested on macOS/Xcode.

---

## C. Directory and File Guide

| Path | Responsibility |
|---|---|
| `backend/` | FastAPI server, SQLite DB, auth/JWT/rate limiting, simulation, prediction, AI assistant, FCM sender, PDF reports, WebSocket manager, and pytest suites (`test_*.py`). |
| `app/` | Static web dashboard UI (`dashboard.html`, `monitoring.js`, `monitoring.css`, `simulation_ai.js`, original `dashboard.*`/`parent.*`/`clinician.*`, `icons/jarvis-ai.png`). |
| `baseline/` | Personalized sinusoidal daily circadian baseline fitting/prediction (`baseline.py`, `models.json`, `test_baseline.py`). |
| `data/` | Frozen 10-child synthetic cohort dataset (`children.csv`), detector outputs (`detections.csv`, `results.csv`, `results_per_child.csv`, `robustness_results.csv`), simulator (`simulator.py`, `test_simulator.py`), real-data CSVs (`data/real/`), plots (`data/plots/`). |
| `detector/` | Fixed 38 °C detector (`fixed_detector.py`), personalized Watch/Fever hysteresis detector (`personalized_detector.py`), live wrapper (`live_detector.py`), metrics/replay/robustness (`metrics.py`, `replay.py`, `robustness.py`), tests (`test_*.py`). |
| `scripts/` | Build/validation utilities (`build_data.py`, `check_dom_refs.py`, `contrast_check.py`, `test_dashboard_phase3.py`, `test_real_data.py`, `start_demo.ps1`, `stop_demo.ps1`). |
| `mobile/` | Expo React Native Android/iOS mobile app, Jest tests (`mobile/__tests__/mobile.test.ts`), config plugin (`plugins/withChildHealthWidgets.js`), widget sources (`widgets/`), generated Android project (`android/`), `google-services.json`. |
| `render.yaml`, `Dockerfile`, `.dockerignore`, `.python-version`, `requirements.txt` | Render deployment spec (Starter + `/var/data` disk), Docker container build, and Python dependency list. |

---

## D. Current Implementation Status

| Feature | Implementation Status | Testing Status | Evidence | Remaining Work |
|---|---|---|---|---|
| 10-child simulator, baseline & detectors | Completed and verified | Completed and verified | `baseline/`, `data/`, `detector/` pass in pytest (`89/89` total suite) | None — preserve thresholds & data unchanged |
| Simulation engine playback & API | Completed and verified | Automated API & WS verified | `backend/simulation_engine.py`, `test_master_upgrade.py` | Physical mobile UI control error handling + E2E test |
| Experimental prediction engine (6h/12h/24h) | Completed and verified | Chronological validation verified | `backend/prediction.py` (`6h` AUC `0.946`, `12h` AUC `0.898`, `24h` AUC `0.8178`) | Verify screen display across 10 children on phone |
| Multilingual AI Assistant (`JARVIS`) | Implemented (backend + web + mobile TTS) | Backend & Jest API client tested; web checked earlier | `backend/assistant.py`, `app/simulation_ai.js`, `AssistantScreen.tsx` | Mobile screen lacks native STT microphone input (uses quick summary + text chat); needs phone check |
| Web dashboard + hamburger drawer + dark mode | Completed and verified | DOM/WCAG contrast + pytest passed | `check_dom_refs.py` (`115` IDs, `0` missing), `contrast_check.py` (9/9 PASS), `test_dashboard_phase3.py` | Full live browser re-test with hardened Phase 3B–3D backend |
| Backend auth, WS roles, rate limits, prod guards | Completed and verified | Automated pytest verified (`89/89` passed) | `backend/security.py`, `auth_api.py`, `ws.py`, `test_backend.py`, `test_platform_phase1.py` | Restart local `uvicorn` on port `8001` so live process picks up Phase 3B–3D code |
| Mobile stability (`ErrorBoundary`, timeouts, token preservation) | Implemented in source | Jest unit-tested (`11/11` in Phase 3A) | `App.tsx`, `ErrorBoundary.tsx`, `api.ts`, `AuthContext.tsx`, `mobile.test.ts` | Build fresh APK containing Phase 3A edits; verify on physical phone |
| Mobile monitoring, charts, alerts, reports, settings | Implemented with known UI/sync bugs | Typecheck & Jest client mocks ran in Phase 3A; phone E2E incomplete | `mobile/src/screens/*.tsx` inspection | Fix confirmed bugs (PDF refresh, Settings Step/URL sync, Alerts `catch`, Widget logout cleanup, History dates) & test on phone |
| Firebase Cloud Messaging push notifications | Partially verified (client + backend code complete; creds missing locally) | Code & mock-sender tests pass; physical device FCM unconfirmed | `backend/fcm.py`, `notifications.ts`, `google-services.json`; live `/health` shows `"push":"disabled"` | Configure Firebase Admin service-account credentials on backend; verify real push in foreground/background/closed states |
| Android native Glance widgets | Implemented in Kotlin & Glance | Included in Gradle dry-run & prior Dec 9 APK | `mobile/android/app/src/main/java/.../widget/*.kt`, `AndroidManifest.xml` | Fix logout `WidgetStorage` cleanup; rebuild APK; test widgets + tap deep links on phone |
| iOS app & WidgetKit widgets | Partially implemented (source only) | Not tested | `mobile/widgets/ios/*.swift`, `app.json` | Requires macOS + Xcode environment |
| Production cloud hosting (Render / Docker) | Config prepared, not deployed | Config validation tests pass; Docker not run locally | `render.yaml`, `Dockerfile`, `backend/.env.example`; `docker` absent on local PC | Pin `requirements.txt`, test Python `3.12.8`, provision secrets on Render `starter`, deploy & verify HTTPS |

---

## E. Completed Work Summary

1. **Core Platform & Master Upgrade (Committed + Uncommitted Extensions):**
   - Built unified authentication/RBAC (`parent`, `clinician`, `admin`), 10-child live simulation replay & synthetic continuation, multilingual assistant (`JARVIS`), chronological logistic+ridge fever forecasting (`6h/12h/24h`), analytics, PDF/JSON reports, web hamburger drawer + dark mode, and mobile + Android Glance / iOS WidgetKit apps.
2. **Phase 1B Baseline Testing:**
   - Verified backend suite (`84/84`), website DOM/contrast checks (`120` refs / `9` contrast pairs), mobile TypeScript, mobile Jest (`7/7`), Expo config, and Gradle dry-run (`28` tasks).
3. **Phase 3A — Mobile Stability & Auth Fixes:**
   - Updated `mobile/src/services/api.ts` and `mobile/src/context/AuthContext.tsx` with `AbortController` timeouts (`15000ms`), `ApiError` (`http`/`timeout`/`network`), `isAuthRejectionError`, non-destructive `tryRefresh`, and `restoreStartupSession` so transient offline/5xx errors preserve valid `SecureStore` tokens.
   - Added root `ErrorBoundary` and `ThemeAwareErrorBoundary` (`mobile/src/components/ErrorBoundary.tsx`, `mobile/App.tsx`).
   - Added 4 Jest regression tests (bringing `mobile/__tests__/mobile.test.ts` to 11 tests).
4. **Phase 3B — Backend Security & Authorization Hardening:**
   - Aligned WebSocket cohort access in `backend/ws.py` with `backend/security.py` (`COHORT_ACCESS_ROLES = {"admin", "clinician"}`) and added `ws_manager.reset()` on `lifespan` startup.
   - Enforced strong `JWT_SECRET` (`>= 32` chars, non-placeholder) in production startup (`validate_security_config`) and blocked `ADMIN_TOKEN` localhost bypass behind forwarded headers or in production.
5. **Phase 3C — Rate Limiting & Demo Auth Safety:**
   - Blocked production startup and `/auth/demo-login` whenever `DEMO_AUTH_ENABLED` is enabled in production.
   - Added thread-safe, in-memory `SlidingWindowRateLimiter` returning `429` + `Retry-After` on `/auth/login`, `/auth/refresh`, `/auth/password-reset/request`, `/auth/password-reset/confirm`, and per-user `/api/notifications/demo` without storing PII/secrets in keys.
6. **Phase 3D — Production Deployment Readiness:**
   - Blocked `EXPOSE_RESET_TOKEN=1` in production; added `EnvironmentAwareCORSMiddleware` + `get_allowed_origins()` forbidding `*`, `http://`, and `localhost` in production; added `X-Forwarded-Proto` HTTPS check + `Strict-Transport-Security` header behind trusted proxies; added `LIVE_MODEL_PATH` env support (`backend/live.py`); updated `render.yaml` (`starter` plan, `/var/data` disk, required env keys) and `Dockerfile` (non-root `/var/data`, `--workers 1`, `HEALTHCHECK`).

---

## F. Current Stopping Point

- **Last Completed Phases:** Phase 3A (mobile stability fixes), Phase 3B (backend authorization/JWT/admin hardening), Phase 3C (rate limiting & demo-auth protection), and Phase 3D (deployment readiness configuration) were implemented and verified via automated backend pytest (**89/89 passed**). Phase 4 read-only USB/APK inspection also confirmed the connected phone (`003847692001389`), ADB reverse forwarding (`tcp:8001`, `tcp:8081`), and in-place debug update compatibility.
- **Stopped Task:** **Phase 2 — Functional Testing and Bug Fixing** was stopped during **code inspection** (Tasks 1–3) before any Phase 2 source fixes were edited and before running interactive physical-device walkthroughs or rebuilding the APK.
- **Changes Made During Stopped Task:** **None.** Zero source files were modified during Phase 2 inspection or handover generation (only `PROJECT_HANDOVER.md` and `CONTINUATION_PROMPT.md` were created as requested).
- **Uncommitted Working Tree State (from Phases 3A–3D & prior mobile icon/UI edits):**
  - Modified backend/app/deployment files: `.dockerignore`, `Dockerfile`, `render.yaml`, `app/dashboard.html`, `app/monitoring.css`, `app/monitoring.js`, `app/simulation_ai.js`, `backend/auth_api.py`, `backend/db.py`, `backend/live.py`, `backend/main.py`, `backend/platform_api.py`, `backend/prediction.py`, `backend/reports.py`, `backend/security.py`, `backend/simulation_engine.py`, `backend/ws.py`, `backend/test_backend.py`, `backend/test_master_upgrade.py`, `backend/test_platform_phase1.py`.
  - Modified mobile files: `mobile/App.tsx`, `mobile/app.json`, `mobile/package.json`, `mobile/package-lock.json`, `mobile/jest.config.js`, `mobile/tsconfig.json`, `mobile/plugins/withChildHealthWidgets.js`, `mobile/__tests__/mobile.test.ts`, `mobile/__tests__/mocks/react-native.ts`, `mobile/src/context/AuthContext.tsx`, `mobile/src/navigation/AppNavigator.tsx`, `mobile/src/services/api.ts`, `mobile/src/services/notifications.ts`, `mobile/src/theme/ThemeProvider.tsx`, `mobile/src/types/health.ts`, and `mobile/src/screens/{Alerts,History,Home,Login,Predictions,Reports,Settings}Screen.tsx`.
  - Untracked assets/artifacts: `app/icons/jarvis-ai.png`, `backend/.env.example`, `mobile/.expo/`, `mobile/android/`, `mobile/assets/`, `mobile/google-services.json`, `mobile/*.bak`, `mobile/src/components/{AppHeader,AppIcons,ChildSelectorModal,ErrorBoundary,SideDrawer}.tsx`, `mobile/src/screens/UpcomingFeaturesScreen.tsx`.
- **Important Runtime Caveat:** The running background `uvicorn` process on `127.0.0.1:8001` and the installed `app-debug.apk` on device `003847692001389` (built `2026-12-09 12:01:58`) both predate the Phase 3A–3D fixes.
- **Exact Next Action to Resume:**
  1. Restart the local FastAPI backend on `127.0.0.1:8001` (with `DEMO_AUTH_ENABLED=1` for local dev).
  2. Fix the confirmed Phase 2 functional bugs (listed in Section I below) one issue at a time with regression tests.
  3. Rebuild the Android debug APK (`app-debug.apk`) with `EXPO_PUBLIC_API_URL=http://localhost:8001` and install it in place (`adb -s 003847692001389 install -r ...`) without clearing data, then run physical-device verification.

---

## G. Environment and Setup

- **OS & Shell:** Windows 11, PowerShell.
- **Python Environment:** Parent workspace venv at `C:\Users\Bhuvan Raj M S\Desktop\smart child fever\.venv\Scripts\python.exe` (currently Python `3.14.7`; target production Python in `.python-version` and `Dockerfile` is `3.12.8`).
- **Mobile Tooling:** Node.js / npm, Expo CLI (`^58.1.1`), Android SDK (`C:\Users\Bhuvan Raj M S\AppData\Local\Android\Sdk`), ADB (`platform-tools\adb.exe`).

### Key Commands (Run from Project Root unless noted)
```powershell
# 1. Start local backend (development mode)
cd "C:\Users\Bhuvan Raj M S\Desktop\smart child fever\smart-child-health-monitor-main"
$env:DEMO_AUTH_ENABLED = "1"
..\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001

# 2. Website URL (served by FastAPI)
# http://127.0.0.1:8001/dashboard.html

# 3. Start Expo Metro (from mobile/)
cd "C:\Users\Bhuvan Raj M S\Desktop\smart child fever\smart-child-health-monitor-main\mobile"
$env:EXPO_PUBLIC_API_URL = "http://localhost:8001"
npx expo start --host localhost --port 8081

# 4. Physical Android USB debugging & reverse forwarding
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb devices
& $adb -s 003847692001389 reverse tcp:8001 tcp:8001
& $adb -s 003847692001389 reverse tcp:8081 tcp:8081
& $adb -s 003847692001389 reverse --list

# 5. In-place debug APK build & install (preserves app data; keep debug keystore signing)
cd "C:\Users\Bhuvan Raj M S\Desktop\smart child fever\smart-child-health-monitor-main\mobile\android"
$env:EXPO_PUBLIC_API_URL = "http://localhost:8001"
.\gradlew.bat assembleDebug
& $adb -s 003847692001389 install -r ".\app\build\outputs\apk\debug\app-debug.apk"
```

### Environment Variables Reference (Never Store Real Secrets Here)
- **`APP_ENV` / `ENVIRONMENT` / `ENV` / `RENDER`:** Triggers production mode when `production`/`prod` (or `RENDER` is `1`/`true`/`yes`).
- **`PORT`:** HTTP listen port (default `8001` locally; set dynamically by Render).
- **`JWT_SECRET`:** Required in production (`>= 32` non-placeholder chars); omitted locally uses ephemeral dev secret.
- **`ADMIN_TOKEN`:** Required in production (`X-Admin-Token` header for destructive/admin routes); unset in production returns `403`.
- **`DEMO_AUTH_ENABLED`:** Must be `0` in production (startup blocks if `1`); set `1` locally for passwordless 10-child demo login.
- **`EXPOSE_RESET_TOKEN`:** Must be `0` in production (startup blocks if `1`); set `1` only in dev/pytest when no SMTP relay exists.
- **`DATABASE_PATH` & `LIVE_MODEL_PATH`:** File paths for SQLite DB and live baseline JSON (use `/var/data/alerts.db` and `/var/data/live_models.json` on Render persistent disk).
- **`ALLOWED_ORIGINS`:** Comma-separated explicit `https://` origins in production (rejects `*`, `http://`, and `localhost`); defaults to localhost origins in dev.
- **`TRUST_PROXY_HEADERS`:** `1` behind trusted TLS proxy (auto `1` on Render), `0` locally to prevent header spoofing.
- **`FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`:** Backend-only Firebase Admin service-account credentials for real FCM dispatch.
- **`COOLDOWN_MINUTES` (`30`), `SIMULATION_AUTO_START` (`1`), `ADVICE_MODE` (`template`|`llm`), `ANTHROPIC_API_KEY`, `LLM_MODEL`**, and **`RATE_LIMIT_*`** (`RATE_LIMIT_ENABLED`, `_LOGIN_MAX`, `_REFRESH_MAX`, `_RESET_REQUEST_MAX`, `_RESET_CONFIRM_MAX`, `_DEMO_NOTIF_MAX`, plus `*_WINDOW_SECONDS`).
- **Mobile (`mobile/.env.example`):** `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_APP_GROUP`.

---

## H. Configuration and Deployment Architecture

| Target | API Base URL Resolution | TLS / Cleartext | Authentication |
|---|---|---|---|
| **Android Emulator** | `mobile/app.json` `extra.apiBaseUrl = http://10.0.2.2:8001` | Debug manifest enables `usesCleartextTraffic=true` | Standard + Dev Demo (`DEMO_AUTH_ENABLED=1`) |
| **Physical Phone (USB)** | `EXPO_PUBLIC_API_URL=http://localhost:8001` (or `Backend Server URL` in Login/Settings) via `adb reverse tcp:8001 tcp:8001` | Debug manifest allows `http://localhost:8001`; WS uses `ws://localhost:8001/ws` | Standard + Dev Demo (`DEMO_AUTH_ENABLED=1`) |
| **Production (Render HTTPS)** | Build APK with `EXPO_PUBLIC_API_URL=https://<deployed-backend-host>` (no `http://` cleartext in release manifest) | Edge TLS + `X-Forwarded-Proto` check + HSTS header | Production JWT + `ADMIN_TOKEN`; `DEMO_AUTH_ENABLED=0`; `EXPOSE_RESET_TOKEN=0` |

- **Current Firebase State:** Android client `google-services.json` and Google Services Gradle plugin (`4.4.4`) are configured in `mobile/`. Backend `backend/fcm.py` supports FCM Admin SDK via env vars, but the local backend does not yet have credentials loaded (`push: disabled`).

---

## I. Known Bugs, Fixed Items, and Technical Risks

### Verified Fixed in Current Codebase (Previously Flagged Issues)
1. **Transient refresh error causing logout:** **FIXED** (`mobile/src/services/api.ts`, `AuthContext.tsx`, verified by Jest tests in Phase 3A).
2. **Missing API request timeouts:** **FIXED** (`fetchWithTimeout` with `AbortController` `15000ms` default in `mobile/src/services/api.ts`, Jest-verified).
3. **Missing root React `ErrorBoundary`:** **FIXED** (`mobile/src/components/ErrorBoundary.tsx` & `mobile/App.tsx`, Jest-verified).
4. **WebSocket `clinician` role mismatch:** **FIXED** (`COHORT_ACCESS_ROLES`, `has_cohort_access`, `is_authorized_for_child_identity` in `backend/security.py` & `backend/ws.py`, pytest-verified).
5. **WS event deduplication key carryover across restarts/test fixtures:** **FIXED** (`ws_manager.reset()` in `backend/ws.py` & `backend/main.py`, pytest-verified).
6. **Production JWT fallback & `ADMIN_TOKEN` localhost proxy bypass:** **FIXED** (`validate_security_config()`, `_has_forwarded_headers()`, `require_admin()` in `backend/security.py`, pytest-verified).
7. **Missing auth/notification rate limiting & demo auth in production:** **FIXED** (`SlidingWindowRateLimiter`, production `DEMO_AUTH_ENABLED` block in `backend/security.py`, `auth_api.py`, `platform_api.py`, pytest-verified).

### Unresolved Bugs & Risks Requiring Action
| Priority | Issue | Exact Location | Details / Next Step |
|---|---|---|---|
| **High** | **PDF download skips 401 token refresh & child state hygiene** | `mobile/src/screens/ReportsScreen.tsx` | `FileSystem.downloadAsync` uses raw `api.getAccessToken()` without triggering `api` refresh if expired; doesn't clear stale `summary` when changing child; lacks `downloading` busy state, date validation, and `cacheDirectory` fallback. |
| **High** | **Notification settings not pushed via WS between web & mobile** | `backend/platform_api.py`, `mobile/src/context/AuthContext.tsx`, `app/monitoring.js` | `POST /api/notifications/settings` does not emit a WS event, so toggling auto-push or cooldown on the web doesn't update open mobile UI until manual refresh. |
| **High** | **Android widget retains child data & JWT token after logout** | `mobile/src/context/AuthContext.tsx`, `mobile/src/services/widgetBridge.ts`, `WidgetStorage` (`ChildWidgetModels.kt`) | `logout()` and `onUnauthorized` clear `SecureStore` but never clear `SharedPreferences` (`schm_widget_prefs`), leaving previous child readings and JWT token accessible to widgets/`WidgetSyncWorker`. |
| **High** | **Silent failures on Mobile Simulation Controls & Server URL update** | `mobile/src/screens/SettingsScreen.tsx` | `Step +1` (returns HTTP `409` while sim running) and `Pause/Resume` lack `try/catch`/error UI; `saveServer()` doesn't reconnect WebSocket or refresh data for the new URL. |
| **High** | **Alert Acknowledge / Resolve lack error catching** | `mobile/src/screens/AlertsScreen.tsx` | `handleAck` and `handleResolve` lack `catch` blocks, causing unhandled rejections with no error message on failure. |
| **High** | **Firebase Admin push unverified on physical device** | Local env (`FIREBASE_CREDENTIALS_JSON` / `GOOGLE_APPLICATION_CREDENTIALS`) | Local backend `/health` currently reports `"push": "disabled"`. Physical FCM foreground/background/terminated delivery is still unverified. |
| **High** | **Release signing uses debug keystore & R8 release build untested** | `mobile/android/app/build.gradle`, `gradle.properties`, `proguard-rules.pro` | `buildTypes.release` currently assigns `signingConfigs.debug`, and `android.enableMinifyInReleaseBuilds=true` (R8) with Expo/RN/FCM/Glance has never been compiled or tested in a release APK. |
| **Medium** | **Mobile `apiBaseUrl` defaults to emulator alias `10.0.2.2`** | `mobile/app.json`, `mobile/src/screens/LoginScreen.tsx` | Physical USB builds must supply `EXPO_PUBLIC_API_URL=http://localhost:8001` (dev) or HTTPS URL (prod); `LoginScreen` `probeHealth` also calls `api.setBaseUrl` immediately on mount. |
| **Medium** | **`ChildProfileScreen` swallows errors & lacks live WS refresh** | `mobile/src/screens/ChildProfileScreen.tsx` | Uses `.catch(() => {})` on `getChildDetail`, has no retry UI, and doesn't re-fetch when `last_valid_timestamp` updates. |
| **Medium** | **`HistoryScreen` partial date inputs trigger 422 / `days` mismatch** | `mobile/src/screens/HistoryScreen.tsx` | Sending unvalidated partial `YYYY-MM-DD` dates produces 422 from `/api/analytics`; custom date windows older than `days` (`1`/`7`) clip `getChildDetail`. |
| **Medium** | **Unpinned Python deps & Python version mismatch** | `requirements.txt`, `.python-version` (`3.12.8`) vs local `.venv` (`3.14.7`) | All 14 pip packages in `requirements.txt` are unpinned; production runs `3.12.8` while local tests ran on `3.14.7`. |
| **Medium** | **Single-worker constraint & no SMTP for password reset** | `backend/simulation_engine.py`, `backend/security.py`, `backend/auth_api.py` | Simulation state and in-memory rate limits require `--workers 1`; SQLite needs Render persistent disk (`/var/data`); production disables `EXPOSE_RESET_TOKEN` with no email sender yet. |
| **Low** | **Mobile AI assistant lacks native speech-to-text mic capture** | `mobile/src/screens/AssistantScreen.tsx` | Supports spoken TTS (`expo-speech`) + text input + quick spoken overview, not live hardware microphone STT. |

---

## J. Security Checklist

- [ ] Set random `>= 32`-character `JWT_SECRET` in Render/production environment (never use example placeholders).
- [ ] Set strong `ADMIN_TOKEN` in production and verify admin routes fail with `403` without `X-Admin-Token`.
- [ ] Confirm `APP_ENV=production`, `DEMO_AUTH_ENABLED=0`, and `EXPOSE_RESET_TOKEN=0` in production.
- [ ] Configure explicit `https://` origin(s) in `ALLOWED_ORIGINS` (never `*`, plain `http://`, or `localhost`).
- [ ] Keep `FIREBASE_CREDENTIALS_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` strictly on backend/host secret store; never put Firebase Admin credentials in `mobile/`, `app/`, or Git.
- [ ] Keep `android:usesCleartextTraffic` disabled in Android release manifests and point release APKs exclusively to `https://`.
- [ ] Replace `signingConfigs.debug` on `buildTypes.release` with a private production release keystore (stored outside Git) before distributing release APKs.
- [ ] Clear `WidgetStorage` (`SharedPreferences`) on logout alongside `SecureStore` tokens.
- [ ] Keep `.env`, `backend/.env`, `alerts.db`, and `*serviceAccountKey*.json` excluded from Git and Docker images.

---

## K. Test History

| Phase | Working Directory | Exact Command | Result & Warnings | Limitations |
|---|---|---|---|---|
| Phase 1B | Project root | `..\.venv\Scripts\python.exe -m pytest -v` | 84 passed, 0 failed (`StarletteDeprecationWarning` on `httpx`/`testclient`) | Historical pre-Phase 3B baseline |
| Phase 1B / 3D | Project root | `..\.venv\Scripts\python.exe scripts\check_dom_refs.py` | PASS (`Checked ids: 115 references; missing: 0`, `classes: 3`, `data attributes: 2` — 120 refs total) | Static HTML/JS ID check only |
| Phase 1B / 3D | Project root | `..\.venv\Scripts\python.exe scripts\contrast_check.py` | PASS (9/9 WCAG contrast checks: `4.59:1` to `11.94:1`) | Token contrast check only |
| Phase 1B / 3A | `mobile/` | `npm run typecheck` (`tsc --noEmit`) | PASS (0 errors) | Last run in Phase 3A; needs re-run after Phase 2 fixes |
| Phase 1B / 3A | `mobile/` | `npm test -- --runInBand` | Phase 1B: 7/7; Phase 3A: **11/11 passed** | Uses mocked `react-native`/`expo` modules (`global.fetch` mocked) |
| Phase 1B | `mobile/` | `npx expo config --json` | PASS | Validates Expo config only |
| Phase 1B | `mobile/android/` | `.\gradlew.bat assembleDebug --dry-run` | PASS (28 tasks resolved; Gradle/Kotlin deprecation warnings present) | Dry-run does not compile Kotlin/C++ or verify R8 |
| Phase 3D (Latest Backend) | Project root | `..\.venv\Scripts\python.exe -m pytest -v` | **89/89 passed** (`176.04s`, 1 `StarletteDeprecationWarning`) | Ran in Python `3.14.7`; FCM mocked; Docker unavailable locally (`DOCKER_NOT_AVAILABLE`); no native Android instrumentation/UI tests |

---

## L. Sequential Remaining Roadmap (Phases 2–10)

### PHASE 2 — Physical Android and Application Functional Testing
- **Objective:** Verify every mobile screen end-to-end on device `003847692001389` against the updated backend (`127.0.0.1:8001`).
- **Exact Tests:** Login/register/forgot-password, persistent session across app restart, Monitoring 10-child switcher & cards, live temperature chart, 6h/12h/24h Predictions, AI Assistant (`AssistantScreen`) text + TTS playback, Alerts modal + acknowledge/resolve + push logs tab, History date presets, Reports summary + PDF share, Settings theme/language/sim controls/server URL, Drawer navigation & hardware back button, offline/loading/error recovery states, and all 4 Glance widgets.
- **Expected Result:** Every screen loads real backend data, recovers cleanly when offline, and displays zero unhandled crashes.
- **Required Evidence:** Fresh `app-debug.apk` built & installed via `adb install -r`, ADB logcat showing zero fatal JS/native exceptions, and observed phone screenshots/logs for each screen.
- **Completion Criteria:** Full checklist executed on physical phone; all discovered defects logged in issue tracker.
- **Blockers & Dependencies:** Restart local backend (`127.0.0.1:8001`) with Phase 3B–3D code; fix Section I mobile bugs or capture reproduction first; ensure `adb reverse tcp:8001 tcp:8001` & `tcp:8081` active.

### PHASE 3 — Website / Backend Integration
- **Objective:** Confirm web dashboard (`http://127.0.0.1:8001/dashboard.html`) and mobile app stay synchronized with one backend source of truth.
- **Exact Tests:** Verify both hit port `8001`; start/pause/resume/stop/step/jump/reset simulation on web; verify live readings, graph continuity (6h/12h/24h/7d/All), child selection, prediction output, and notification cooldown/auto-push changes appear consistently on both web and mobile; verify `401`/`403`/disconnected handling.
- **Expected Result:** Identical child temperatures, alerts, simulation state, and notification settings across web and mobile without stale caches.
- **Required Evidence:** Browser console/network clean (`0` 500s), WebSocket event verification, and observed mobile state match.
- **Completion Criteria:** Real-time changes propagate cleanly between web and mobile with RBAC enforced.
- **Blockers & Dependencies:** Needs restarted `uvicorn` and WS broadcast fix for `notification_settings.updated`.

### PHASE 4 — Firebase Push Notifications
- **Objective:** Verify genuine end-to-end FCM delivery on physical Android phone `003847692001389`.
- **Exact Tests:** Provision Firebase Admin credentials on backend (`push: enabled`); verify Android notification permission prompt & `fever-alerts` channel; confirm real FCM token registration in `POST /api/notifications/tokens`; trigger website `Send Demo Notification to Mobile` (`POST /api/notifications/demo`) AND simulation fever alert under (1) foreground, (2) background, (3) terminated app; tap notification to verify deep link opens `Alerts`; verify cooldown & token refresh/logout deregistration (`DELETE /api/notifications/tokens`).
- **Expected Result:** Backend logs Firebase `projects/.../messages/...` ID; phone panel displays notification with alert details; tapping opens `Alerts` for target child.
- **Required Evidence:** Backend Firebase message ID log (with FCM token masked), notification delivery rows in `GET /api/notifications/history`, and confirmation of actual alert receipt on phone.
- **Completion Criteria:** All 3 app states + tap routing + cooldown/dedup verified on physical hardware.
- **Blockers & Dependencies:** Explicit user approval to dispatch real push + valid Firebase Admin service-account credentials (`FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`).

### PHASE 5 — Bug Fixing and Regression Testing
- **Objective:** Resolve all confirmed Critical/High/Medium bugs from Phase 2–4 safely.
- **Exact Tests:** Fix one issue at a time (Reports PDF token refresh & validation, Widget logout `SharedPreferences` cleanup, `notification_settings.updated` WS sync, `SettingsScreen` simulation & URL reconnection, `AlertsScreen` error handling, `ChildProfileScreen`/`HistoryScreen` fixes), add Jest + pytest regression tests, run full `pytest`, `npm run typecheck`, `npm test -- --runInBand`, and re-test on physical phone.
- **Expected Result:** Zero regressions; all backend + mobile tests pass; verified on device `003847692001389`.
- **Required Evidence:** Exact post-fix command outputs (`pytest`, `tsc`, `jest`) and phone re-verification.
- **Completion Criteria:** All Priority Critical/High bugs closed and verified.
- **Blockers & Dependencies:** Completion of Phase 2 bug audit and explicit fixes.

### PHASE 6 — Android Production Build
- **Objective:** Produce a properly signed release APK with R8/ProGuard verified and widgets/FCM intact.
- **Exact Tests:** Configure dedicated release keystore in `android/app/build.gradle` (via local/CI keystore properties, not in Git); set release `EXPO_PUBLIC_API_URL` (`https://...`); run `.\gradlew.bat assembleRelease` with `android.enableMinifyInReleaseBuilds=true`; verify custom ProGuard keep rules (`ChildHealthGlanceWidget`, Glance/WorkManager/FCM/React classes); test upgrade installation over signed build; verify permissions (`POST_NOTIFICATIONS`), 4 widgets, and release network behavior.
- **Expected Result:** Release APK compiles cleanly with R8 enabled, launches without ProGuard class-not-found crashes, connects over HTTPS, receives FCM, and updates widgets.
- **Required Evidence:** Successful `assembleRelease` build log, `apksigner verify` output (non-debug cert), and physical phone smoke test of the release APK.
- **Completion Criteria:** Reproducible signed `app-release.apk` verified on hardware.
- **Blockers & Dependencies:** Production HTTPS backend URL (Phase 7) and release keystore creation by project owner.

### PHASE 7 — Backend Production Deployment
- **Objective:** Host the hardened FastAPI backend over public HTTPS with persistent SQLite storage.
- **Exact Tests:** Pin dependencies in `requirements.txt` and validate on Python `3.12.8` (Docker/venv); deploy to Render `starter` per `render.yaml` with `/var/data` persistent disk; configure `JWT_SECRET`, `ADMIN_TOKEN`, `ALLOWED_ORIGINS`, `FIREBASE_CREDENTIALS_JSON`, `APP_ENV=production`, `DEMO_AUTH_ENABLED=0`, `EXPOSE_RESET_TOKEN=0`; test `/health`, HTTPS enforcement, CORS rejection of localhost, WS over `wss://`, persistent DB recovery across service restart, and SQLite backup procedure.
- **Expected Result:** Cloud backend responds on `https://<domain>/health` with `status=ok`, `push=enabled`, `demo_auth_enabled=false`, and preserves DB records across restarts.
- **Required Evidence:** Live `/health` output, Render deploy/disk mount confirmation, restart persistence check.
- **Completion Criteria:** Stable single-worker HTTPS backend running continuously independent of the local PC.
- **Blockers & Dependencies:** Render paid/Starter account + owner secrets provisioning + Python `3.12.8` dependency lock check.

### PHASE 8 — Website Deployment
- **Objective:** Serve and verify the web dashboard over the production HTTPS origin.
- **Exact Tests:** Verify web dashboard origin matches `ALLOWED_ORIGINS`; test Chrome desktop & mobile layouts at `https://<deployed-domain>/dashboard.html`; verify TLS, service worker scope (`/firebase-messaging-sw.js`), WebSocket `wss://` connection, login/RBAC, graphs, JARVIS assistant, PDF preview/download, and website-to-mobile demo notification CTA.
- **Expected Result:** Dashboard operates cleanly in production Chrome with zero CORS or mixed-content errors.
- **Required Evidence:** Production browser console/network clean and verified login/WS/notification flow.
- **Completion Criteria:** Production web app verified end-to-end.
- **Blockers & Dependencies:** Phase 7 backend deployment & exact domain assignment.

### PHASE 9 — Final End-to-End Testing (USB-Independent)
- **Objective:** Prove the complete ecosystem works over cellular/Wi-Fi with USB disconnected and local PC off.
- **Exact Tests:** Disconnect USB cable; install release APK pointing to `https://<domain>`; test parent login, multi-user isolation, live simulated readings & WS sync, website -> backend -> physical phone FCM notification (foreground/background/closed), widget periodic refresh, and backend restart data persistence.
- **Expected Result:** All web, backend, mobile, push notification, and widget workflows succeed over the public internet.
- **Required Evidence:** Verified E2E test log with USB disconnected and backend logs showing genuine FCM message IDs.
- **Completion Criteria:** Zero blockers across web, cloud backend, and mobile device.
- **Blockers & Dependencies:** Phases 6, 7, and 8 complete.

### PHASE 10 — Final Release and GitHub Distribution
- **Objective:** Publish the verified release APK via GitHub Releases with clean documentation.
- **Exact Tests:** Run final `pytest`, `tsc`, `jest`, static checks, security/secret audit (`git status`/`git diff` ensuring zero secrets or `alerts.db` committed), verify release APK checksum (`SHA-256`), draft GitHub Release notes, Android sideload install guide, and parent onboarding steps.
- **Expected Result:** Clean repository, verified signed release APK attached to GitHub Release, and reproducible install documentation.
- **Required Evidence:** Final secret scan pass, SHA-256 checksum, final test pass report, and user approval before publishing.
- **Completion Criteria:** Release APK live on GitHub Releases and verified installable.
- **Blockers & Dependencies:** Explicit user approval to tag/publish release on GitHub.
