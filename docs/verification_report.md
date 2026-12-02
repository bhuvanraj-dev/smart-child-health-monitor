# Deployment and runtime verification report

**Run date:** 2026-11-14
**Scope:** Final deployment-readiness audit. No detector thresholds, dataset
logic, baseline logic, or results were changed. No commit or push was made.

## Results

| Check | Result | Evidence |
|---|---|---|
| Folder tests | PASS | `data`: 3 passed; `baseline`: 1 passed; `detector`: 13 passed; `backend`: 29 passed. All used `--timeout=60`; backend emitted one Starlette/httpx deprecation warning. |
| Seeded data pipeline | PASS | Ran `python scripts/build_data.py` twice. SHA-256 hashes for all five runtime outputs were unchanged from before the first run and identical after both runs. Hashes are listed below. |
| Dashboard Evaluation values | PASS | Browser-rendered cohort table (3 rows) exactly matched the rows derived from `/summary`; `/summary` exactly matched `data/results.csv`. Its per-child table (30 rows) and API response exactly matched `data/results_per_child.csv`. |
| Static app and API/docs routes | PASS | `GET /`, `/dashboard.html`, `/firebase-messaging-sw.js`, `/health`, `/children`, `/readings`, `/demo-presets`, `/summary`, `/message`, `/advice`, `/alerts`, `/docs`, `/redoc`, and `/openapi.json` returned 200. Worker response was JavaScript with `Service-Worker-Allowed: /`. |
| Alert and token routes | PASS | `POST /register-token` and `POST /alert` returned 200. With push status mocked disabled, `/alert` returned a clear disabled reason; no Firebase send occurred. |
| Live routes and DELETE protection | PASS | `POST /live/readings` returned 201; `GET /live/readings`, `/live/status`, and `/live/children` returned 200. DELETE returned 403 without the token and 200 with `X-Admin-Token`. |
| Secret scan | PASS | No credential filenames were found in Git history. The key-marker text appeared in 8 historical commits (16 occurrences), only in prior versions of this audit report; no PEM blocks or structured key values were found. No key material was detected. |
| Working tree / commit | PASS | No commit or push was made. |
| Test dependency warning | WARN | Current Starlette/httpx integration emits a deprecation warning; tests still pass. |
| External deployment and push delivery | WARN | Render was not deployed and real Firebase delivery was not attempted; those require project credentials and external service setup. |

### SHA-256 results

For each file, the recorded hash before the pipeline and after each run was
identical:

| Runtime output | SHA-256 |
|---|---|
| `data/children.csv` | `598A4F93061FE01C24E0560D9628A09984EF4FE0D837A9AEE9E8134B4DDF8D91` |
| `baseline/models.json` | `5C9B05BC7D7CECA92DC7D21173D9670DD50459FEC15B5FB1AD12C20C307DA77D` |
| `data/detections.csv` | `8771442478CFD3B5D2FB146714DB0D68A11AF923321E95F58A353EC9FDB8FBD0` |
| `data/results.csv` | `7C67407D0721B478542AC74E1C447A4974EE31E7D30881C3FA8E795BDED0DA01` |
| `data/results_per_child.csv` | `C7CB4444A86AF7FF8CD268474F02FF839B1645BF9982EF48D1D7AAF8C1589796` |

## Prioritized to-do

1. **P1 — Before public deployment:** set a strong `ADMIN_TOKEN`; add
   `FIREBASE_CREDENTIALS_JSON` only if push delivery is required.
2. **P1 — If live records must persist:** attach a Render persistent disk and
   point `DATABASE_PATH` to it. Free-service filesystems may reset.
3. **P2 — Deployment verification:** create the Render service and run the
   post-deploy health, dashboard, and browser-push checks using the project's
   Firebase web configuration.
4. **P3 — Dependency maintenance:** review the Starlette/httpx deprecation when
   updating the test dependencies.
