# Project Verification Report

Verification was run from the repository root on 2026-11-07. The simulator,
baseline fit, detector runner, and metrics pipeline were run in that order.
Detector thresholds and result values were not edited to pass checks; generated
files were produced by the existing pipeline.

## PASS/FAIL summary

| Step | Result | Evidence |
|---|---|---|
| 1. Full and per-folder tests | PASS | Root: 17 passed. `data/`: 3; `baseline/`: 1; `detector/`: 8; `backend/`: 5. |
| 2. Pipeline and outputs | PASS | All four commands completed and generated their requested files. Sizes and row counts are listed below. |
| 3. Frozen interfaces | PASS | Dataset shape, healthy first week, states, payload fields, and neutral templates all checked. |
| 4. Expected metric patterns | PASS, with caveats | High-baseline fixed false alarms and fixed missed episodes were present; personalized Fever-only detected all labeled episodes. Full numbers are below. |
| 5. Replay dry-runs | PASS | Both detectors were dry-run for child_8; both were dry-run around child_10's first labeled episode. |
| 6. Backend tests/startup | PASS | Backend tests: 5 passed. Uvicorn started; `GET /health` returned HTTP 200 and `{"status":"ok"}`; temporary process stopped. |
| 7. Sensitive-file check | PASS | The three specified paths are ignored and are not tracked; nothing was staged for a commit. |

Pytest emitted one pre-existing Starlette/httpx deprecation warning in backend
tests; no tests failed.

## 1. Test results

The full command `python -m pytest -q` reported **17 passed**.

| Folder | Passed | Failed |
|---|---:|---:|
| `data/` | 3 | 0 |
| `baseline/` | 1 | 0 |
| `detector/` | 8 | 0 |
| `backend/` | 5 | 0 |

The folder counts sum to the root total.

## 2. Pipeline outputs

| Pipeline step | Output file | Size (bytes) | Rows / items |
|---|---|---:|---:|
| `python data/simulator.py` | `data/children.csv` | 575,905 | 14,400 |
| `python baseline/baseline.py` | `baseline/models.json` | 2,293 | 10 models |
| `python detector/run_detectors.py` | `data/detections.csv` | 785,035 | 11,040 |
| `python detector/metrics.py` | `data/results.csv` | 571 | 3 |
| `python detector/metrics.py` | `data/results_per_child.csv` | 2,772 | 30 |

The run produced these plots (row count does not apply to images):

| PNG file | Size (bytes) |
|---|---:|
| `data/plots/child_1_baseline.png` | 82,150 |
| `data/plots/child_8_baseline.png` | 82,611 |
| `data/plots/child_9_baseline.png` | 81,606 |
| `data/plots/detector_sensitivity.png` | 19,297 |
| `data/plots/false_alarms_per_child_per_day.png` | 22,754 |
| `data/plots/fever_episode_week.png` | 92,104 |
| `data/plots/high_baseline_child_8_detectors.png` | 111,176 |
| `data/plots/high_baseline_healthy_week.png` | 116,381 |
| `data/plots/low_baseline_child_9_detectors.png` | 108,892 |
| `data/plots/low_baseline_fever_episode.png` | 98,163 |
| `data/plots/typical_normal_day.png` | 65,282 |

## 3. Frozen interfaces

| Check | Result | Observed value |
|---|---|---|
| `children.csv` exact columns | PASS | `child_id, timestamp, temperature_c, sleep_flag, fever_label` |
| Cohort layout | PASS | 10 children x 30 days; 300 child-days; exactly 48 rows per child per day |
| First seven days have no fever labels | PASS | 0 positive labels |
| Personalized detector states | PASS | `Normal`, `Watch`, `Fever` only |
| Replay alert payload | PASS | Exactly `child_id`, `level`, `temperature`, `message`, `timestamp` |
| Replay message safety check | PASS | Both templates include “not a medical diagnosis”; no drug or dose terms found |

## 4. Metric pattern

Per-child false alarm rates are events per child-day. “Personalized” below means
the Fever-only mode; the Watch-or-Fever mode is also shown for context.

| Child | Fixed false alarms/day | Personalized Fever-only/day | Personalized Watch-or-Fever/day |
|---|---:|---:|---:|
| `child_7` | 1.130435 | 0.000000 | 0.086957 |
| `child_8` | 1.913043 | 0.000000 | 0.000000 |

| Child | Fixed missed episodes | Personalized Fever-only missed | Personalized Watch-or-Fever missed |
|---|---:|---:|---:|
| `child_9` | 3 | 0 | 0 |
| `child_10` | 4 | 0 | 0 |

| Detector mode | Sensitivity | Precision | False alarms/child/day | Median delay (minutes) | P90 delay (minutes) | Missed episodes |
|---|---:|---:|---:|---:|---:|---:|
| Fixed | 0.781250 | 0.426230 | 0.304348 | 30 | 186 | 7 |
| Personalized (Fever only) | 1.000000 | 1.000000 | 0.000000 | 0 | 30 | 0 |
| Personalized (Watch or Fever) | 1.000000 | 0.878049 | 0.021739 | -60 | -30 | 0 |

The expected qualitative pattern is present: the fixed 38 C detector raises
many more false alarms for high-baseline children, while missing all labeled
episodes in children 9 and 10; both personalized modes detect all labeled
episodes in this dataset. Watch-or-Fever gives earlier alerts (negative delay)
at the cost of some false alarms. These are measurements on this generated
cohort, not a guarantee of real-world performance.

## 5. Replay dry-runs

All commands used `--dry-run`; no backend alert requests or push notifications
were sent.

| Child / range | Detector | Readings processed | Dry-run alerts |
|---|---|---:|---|
| `child_8`, first 3 days | Fixed | 144 | 7 Fever |
| `child_8`, first 3 days | Personalized | 144 | 1 Watch, 1 Fever |
| `child_10`, 2026-10-09 through 2026-10-11 (contains first episode) | Fixed | 97 | 0 |
| `child_10`, same window | Personalized | 97 | 2 Watch, 1 Fever |

The fixed detector did not alert on child_10's first labeled episode in that
window. The personalized replay issued an early Watch alert, then additional
transitions; this agrees with the episode metrics above.

## 6. Backend check

`python -m pytest backend -q` reported **5 passed**. The requested Uvicorn
command started successfully. `GET http://127.0.0.1:8001/health` returned HTTP
200 with `{"status":"ok"}`. The temporary Uvicorn process was stopped afterward.

## 7. Sensitive paths

| Path | Tracked? | Ignored? |
|---|---|---|
| `backend/.env` | No | Yes (`.env`) |
| `backend/serviceAccountKey.json` | No | Yes (`serviceAccountKey*.json`) |
| `backend/alerts.db` | No | Yes (`*.db`) |

The working tree was clean before these report artifacts were created. No
commit was made; the report and HTML index are the only intended new files.

## Problems and changes

No verification failures were found, and no product code, detector threshold,
or computed result was changed during this verification. Pipeline outputs were
regenerated by their scripts. The only warning was the existing Starlette
deprecation notice mentioned above.
