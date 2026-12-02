# Smart Child Health Monitor

Personalized fever detection using per-child temperature baselines, with a
FastAPI alert service and Firebase Cloud Messaging (FCM) web push. This project
uses simulated data and is not a diagnostic tool.

## Folder layout

```text
data/       Simulated readings and generated outputs
baseline/   Per-child baseline fitting and saved models
detector/   Fixed/personalized detectors, metrics, and alert replay
backend/    FastAPI alert API, SQLite history, and FCM sender
app/        Browser notification and alert-history page
docs/       Interfaces and Firebase setup notes
```

## Run the data pipeline

Run these commands from the repository root in Windows PowerShell. Python 3.10
or newer is required.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Generate the seeded cohort, fit each child's baseline using the first seven
days, classify readings from day eight onward, and evaluate the results:

```powershell
python scripts/build_data.py
```

The scripts write `data/children.csv`, `baseline/models.json`,
`data/detections.csv`, `data/results.csv`, `data/results_per_child.csv`, and
plots under `data/plots/`.

## Run the backend

In a PowerShell terminal from the repository root, set the cooldown to `0`
for the dashboard demo so repeated simulated alerts are not suppressed. Firebase
service-account credentials are only needed when testing actual push delivery.

```powershell
$env:COOLDOWN_MINUTES = "0"
python -m uvicorn backend.main:app --reload --port 8001
```

The backend serves the app directory as well as the API. Check
`http://localhost:8001/health` for the API health response; the dashboard is at
`http://localhost:8001/dashboard.html`. If Firebase credentials are not set,
the backend still starts and reports push as disabled.

## Deployment

### Deploy to Render

1. Push this repository to GitHub, then in Render choose **New + → Web
   Service** and connect the repository.
2. Select the Python runtime. The pinned version is in `.python-version`.
   `render.yaml` supplies the build command, start command, and `/health` check:

   ```sh
   pip install -r requirements.txt && python scripts/build_data.py
   python -m uvicorn backend.main:app --host 0.0.0.0 --port $PORT
   ```

3. Configure the environment variables below in the Render dashboard. Render
   supplies `PORT` for the service; locally it defaults to `8001`. Set
   `ADMIN_TOKEN` to a strong value before using destructive endpoints remotely.
4. To enable push, add `FIREBASE_CREDENTIALS_JSON` as a secret environment
   variable and paste the complete Firebase service-account JSON into its value.
   Do not add the JSON file or its contents to the repository. If using a
   mounted credential file instead, set `GOOGLE_APPLICATION_CREDENTIALS` to its
   path; the JSON environment variable takes precedence.
5. After deploy, open `/dashboard.html` and run the post-deploy checklist below.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8001` | HTTP port. Hosting platforms such as Render provide their own value. |
| `COOLDOWN_MINUTES` | `30` | Minimum time between push notifications for the same child and alert level; `0` disables cooldown suppression. |
| `DATABASE_PATH` | `backend/alerts.db` | SQLite database path. Relative paths are resolved from the repository root. |
| `ALLOWED_ORIGINS` | `http://localhost:8000` | Comma-separated CORS origin allowlist. Same-origin deployment does not require CORS. |
| `ADMIN_TOKEN` | unset | Required in `X-Admin-Token` for destructive/admin endpoints. If unset, those endpoints are limited to localhost. |
| `FIREBASE_CREDENTIALS_JSON` | unset | Full Firebase service-account JSON string. When absent, the backend tries `GOOGLE_APPLICATION_CREDENTIALS`. |
| `GOOGLE_APPLICATION_CREDENTIALS` | unset | Path to a Firebase service-account JSON file; fallback when `FIREBASE_CREDENTIALS_JSON` is absent. |
| `ADVICE_MODE` | `template` | Set to `llm` to enable Anthropic rewriting of already-detected results. |
| `ANTHROPIC_API_KEY` | unset | Anthropic API key used only when `ADVICE_MODE=llm`. No key leaves advice in template mode. |
| `LLM_MODEL` | `claude-haiku-5-5` | Anthropic model name; confirm the exact model identifier in Anthropic's current documentation before enabling LLM advice. |

With neither Firebase credential configured, `/health` reports `"push":"disabled"`
and `/alert` returns a clear reason when a push cannot be sent; the rest of the
service remains available.

### Local development and ngrok fallback

Local development remains split across the same two servers. Start FastAPI on
port 8001, then run `python -m http.server 8000 --directory app` from the
repository root. The dashboard uses `http://localhost:8001` for API calls only
when it is opened from `http://localhost:8000`; when served by FastAPI it uses
the same origin.

If a public URL is needed without deploying, install ngrok and run:

```sh
ngrok http 8001
```

### Post-deploy checklist

- `GET /health` returns `status: ok`, `data: ok`, the configured cooldown, and
  the expected push state.
- `/` and `/dashboard.html` load, and the dashboard's charts and demo presets
  populate.
- `GET /firebase-messaging-sw.js` returns JavaScript and
  `Service-Worker-Allowed: /`.
- `GET /demo-presets` returns five presets.
- If push is configured, register a browser token and verify an alert. If it is
  not configured, verify `/alert` reports push as disabled instead of failing
  the service.
- Verify destructive operations are rejected without `X-Admin-Token`.

Render's free service may sleep when idle, and its filesystem may reset. Alerts
and live readings can therefore be lost unless a persistent disk is attached;
set `DATABASE_PATH` to a location on that disk to preserve the SQLite database.
Live readings are not diagnostic and should use pseudonymous child IDs.

## Run the web app

The existing `app/index.html` remains the FCM test page. The dashboard loads
Chart.js from its local `app/vendor/` copy and is served alongside it. In a
second PowerShell terminal from the repository root, run:

```powershell
python -m http.server 8000 --directory app
```

Open `http://localhost:8000/dashboard.html`. The dashboard uses generated
readings and does not change the FCM test page. Configure the Firebase web app
values and VAPID key in `app/firebase-config.js` (see
[docs/fcm-setup.md](docs/fcm-setup.md)) before testing browser push.

### One-command dashboard demo

From the repository root, start the backend and web app in separate windows,
wait for backend health, and open the dashboard:

```powershell
.\scripts\start_demo.ps1
```

Stop both servers with:

```powershell
.\scripts\stop_demo.ps1
```

### Six-step dashboard demo

1. In **Live monitor**, choose **High-baseline false alarms — Fixed** and press
   **Start**.
2. Choose **Same false-alarm window — Personalized** and press **Start**.
3. Choose **Lowest healthy mean, first fever — Fixed** and press **Start**.
4. Choose **Lowest healthy mean, first fever — Personalized** and press
   **Start**.
5. Choose **Typical child, clear fever — Compare** and press **Start**.
6. Open **Evaluation** and compare the tables. Then return to **Live monitor**;
   with Firebase configured, enable push notifications, select **Send push
   alerts to this browser**, and replay a detector alert.

All dashboard readings and results are simulated and are not clinical
performance or medical advice.

### Real-data validation context

The derived 24-hour real-data summaries use the public Zenodo dataset
"Twenty four hour continuous temperature recordings in patients presented with
Undifferentiated fever" (Dakappa and Chakrapani; Pradeepa H D and Chakrapani M,
2022), DOI [10.5281/zenodo.5851966](https://doi.org/10.5281/zenodo.5851966),
licensed under CC BY 4.0. See [docs/real_data_notes.md](docs/real_data_notes.md)
for limitations. These recordings are descriptive and do not validate the
personalized detector or constitute clinical evidence.

## Replay detector alerts

With the backend running and a browser token registered, run from the
repository root in another terminal. Use `--dry-run` to print payloads without
calling the API or sending push notifications.

```powershell
python detector/replay.py --child child_4 --as-child child_1 --detector personalized --days 7 --speed 0 --dry-run
python detector/replay.py --child child_4 --as-child child_1 --detector fixed --days 7 --speed 0 --dry-run
```

Remove `--dry-run` to POST alert transitions to the local backend.

## Robustness evaluation

Run the reproducible stress scenarios from the repository root:

```powershell
python detector/robustness.py
```

This reuses the simulator, baseline, detector, and metric implementations and
writes `data/robustness_results.csv` plus grouped false-alarm and sensitivity
plots under `data/plots/`. It does not rewrite `data/children.csv` or the
existing results files. The seed results include mean and standard deviation;
each scenario also reports children 1–5 and 6–10 separately.

## Run tests

```powershell
python -m pytest -q
```

Backend tests can also be run alone:

```powershell
python -m pytest backend -q
```
