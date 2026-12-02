# Smart Child Health Monitoring System — Platform Upgrade Guide

## 1. Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8001` | FastAPI server port |
| `DATABASE_PATH` | `backend/alerts.db` | SQLite database path |
| `COOLDOWN_MINUTES` | `30` | Per-child, per-level FCM push cooldown (`0` disables) |
| `ALLOWED_ORIGINS` | `http://localhost:8000` | CORS origins (comma-separated) |
| `ADMIN_TOKEN` | unset | Required in `X-Admin-Token` for destructive endpoints off localhost |
| `JWT_SECRET` | ephemeral dev secret | HMAC-SHA256 signing secret for parent/admin JWT tokens |
| `JWT_ACCESS_MINUTES` | `60` | Access token lifetime in minutes |
| `JWT_REFRESH_DAYS` | `14` | Refresh token lifetime in days |
| `ADMIN_INVITE_CODE` | unset | Optional invite code allowing `role=admin` registration |
| `EXPOSE_RESET_TOKEN` | `0` | Set to `1` only in dev/test to return reset tokens in HTTP responses |
| `DEVICE_OFFLINE_TIMEOUT_SECONDS` | `300` | Seconds before a silent device becomes `Disconnected` |
| `DEVICE_STALE_TIMEOUT_SECONDS` | `120` | Seconds before the latest reading is flagged `Stale data` |
| `FIREBASE_CREDENTIALS_JSON` | unset | Full Firebase service-account JSON string |
| `GOOGLE_APPLICATION_CREDENTIALS` | unset | Path to Firebase service-account JSON file |

## 2. Database Schema Extensions (`backend/db.py`)

Preserves all legacy tables (`tokens`, `alerts`, `push_cooldowns`, `live_readings`, `live_alerts`) and adds:
- `users`: Parent/admin accounts with PBKDF2-HMAC-SHA256 password hashes and reset token hashes.
- `children`: Child profiles (`child_id`, `display_name`, `age_months`, `notes`, `avatar_color`).
- `parent_children`: Many-to-many authorized guardian links (`(parent_id, child_id)`).
- `fcm_tokens`: Multi-parent, multi-device FCM registration tokens (`user_id`, `child_id`, `token`, `platform`, `device_label`, `is_active`).
- `devices`: Registered monitoring devices with configurable offline/stale timeouts, `last_seen_at`, `last_valid_timestamp`, `last_valid_temperature_c`, and `sensor_error`.
- `notification_logs`: Delivery audit trail (`sent`, `failed`, `cooldown_suppressed`, `expired_token`, `push_disabled`, `no_tokens`).
- `data_quality_events`: Validation & sensor quality log (`invalid_reading`, `duplicate_reading`, `missing_gap`, `sensor_error`, `stale_reading`).

## 3. New & Extended API Contracts

### Authentication (`/auth`)
- `POST /auth/register`: Register a parent (or admin with `admin_invite_code`) and optionally link `child_ids`.
- `POST /auth/login`: Authenticate and receive `access_token`, `refresh_token`, `user`, `child_ids`.
- `POST /auth/refresh`: Exchange `refresh_token` for fresh tokens.
- `POST /auth/logout`: Authenticated logout acknowledgment.
- `POST /auth/password-reset/request` & `POST /auth/password-reset/confirm`: Password recovery flow.
- `GET /auth/me`: Current authenticated user and linked `child_ids`.

### Platform APIs (`/api`, JWT Bearer required; parent-scoped)
- `GET /api/overview`: Aggregate KPIs (`total_children`, `active_monitoring_devices`, `online_devices`, `offline_devices`, `stale_devices`, `active_alerts`, `recent_readings_count`).
- `GET /api/children`, `POST /api/children`, `GET /api/children/{child_id}`, `PATCH /api/children/{child_id}`, `POST /api/children/{child_id}/parents`: Authorized child profiles and guardian sharing.
- `GET /api/analytics?child_id=...&period=daily|weekly|monthly&start_date=...&end_date=...`: Temperature trend buckets, status distribution, reading & alert frequency.
- `GET /api/alerts`, `POST /api/alerts/{alert_id}/acknowledge`, `POST /api/alerts/{alert_id}/resolve`: Alert lifecycle management.
- `GET /api/devices`, `POST /api/devices`, `PATCH /api/devices/{device_id}`, `POST /api/devices/{device_id}/heartbeat`: Device registration & status tracking (`Connected`, `Disconnected`, `No data received`, `Stale data`).
- `POST /api/notifications/tokens`, `DELETE /api/notifications/tokens`, `GET /api/notifications/tokens`, `GET /api/notifications/history`: Multi-device FCM token & delivery log management.
- `GET /api/data-quality`: Validation outcomes (`missing_readings`, `invalid_readings`, `duplicate_readings`, `stale_readings`, `sensor_errors`).
- `GET /api/widget/summary`: Compact snapshot consumed by Android/iOS home-screen widgets.
- `GET /api/reports/child/{child_id}/summary` & `GET /api/reports/child/{child_id}/pdf`: Authorized report preview and downloadable PDF.

## 4. WebSocket Events (`/ws?token=<JWT>`)

- Client -> Server: `{"action": "ping"}`, `{"action": "subscribe", "child_ids": ["..."]}`, `{"action": "unsubscribe", "child_ids": ["..."]}`.
- Server -> Client envelope: `{ "event_id": "...", "sequence": 1, "type": "...", "child_id": "...", "timestamp": "...", "payload": { ... } }`.
- Event types: `connection.ready`, `pong`, `subscription.updated`, `reading.created`, `status.changed`, `alert.created`, `alert.updated`, `device.updated`, `error`.

## 5. Mobile & Widget Build / Firebase Setup

1. **Firebase Credentials**:
   - Backend: Set `FIREBASE_CREDENTIALS_JSON` or `GOOGLE_APPLICATION_CREDENTIALS` to your Firebase Admin SDK service-account JSON.
   - Android app: Place `google-services.json` inside `mobile/` and add `"googleServicesFile": "./google-services.json"` under `expo.android` in `mobile/app.json`.
   - iOS app: Place `GoogleService-Info.plist` inside `mobile/` and add `"googleServicesFile": "./GoogleService-Info.plist"` under `expo.ios` in `mobile/app.json`, and upload your APNs key in Firebase Console.
2. **Android Build & Widget Installation**:
   - `cd mobile && npm install`
   - `npx expo prebuild --platform android`
   - `npx expo run:android` (requires Android SDK + emulator/device)
   - Long-press Android home screen -> **Widgets** -> **Smart Child Health Monitor** -> select child profile.
3. **iOS Build & Widget Installation (macOS + Xcode required)**:
   - `cd mobile && npm install`
   - `npx expo prebuild --platform ios`
   - Open `mobile/ios/*.xcworkspace` in Xcode, add a **Widget Extension** target named `ChildHealthWidgetExtension` pointing to `mobile/ios/ChildHealthWidgetExtension/ChildHealthWidget.swift`, enable **App Groups** (`group.com.smartchildmonitor.shared`) on both the main app and widget extension targets, and build with `npx expo run:ios`.
   - Long-press iOS home screen -> **+** -> **Smart Child Health Monitor** -> Edit Widget to choose child.
