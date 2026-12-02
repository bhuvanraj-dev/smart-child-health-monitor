# Report Numbers

## Dataset
- Children: 10
- Days: 30
- Readings: 14400

### Per-child profile
- `child_1`: mean healthy 36.827824 C; healthy peak-minus-mean amplitude 1.174176 C; fever episodes 4; peak 39.232000 C
- `child_10`: mean healthy 36.171074 C; healthy peak-minus-mean amplitude 0.875926 C; fever episodes 4; peak 37.740000 C
- `child_2`: mean healthy 36.790752 C; healthy peak-minus-mean amplitude 1.124248 C; fever episodes 2; peak 39.435000 C
- `child_3`: mean healthy 36.929261 C; healthy peak-minus-mean amplitude 0.784739 C; fever episodes 2; peak 39.595000 C
- `child_4`: mean healthy 36.508302 C; healthy peak-minus-mean amplitude 1.251698 C; fever episodes 3; peak 39.494000 C
- `child_5`: mean healthy 36.624529 C; healthy peak-minus-mean amplitude 1.115471 C; fever episodes 3; peak 39.404000 C
- `child_6`: mean healthy 36.861150 C; healthy peak-minus-mean amplitude 1.175850 C; fever episodes 4; peak 39.670000 C
- `child_7`: mean healthy 37.380646 C; healthy peak-minus-mean amplitude 1.341354 C; fever episodes 4; peak 39.974000 C
- `child_8`: mean healthy 37.422808 C; healthy peak-minus-mean amplitude 1.091192 C; fever episodes 3; peak 40.268000 C
- `child_9`: mean healthy 36.164963 C; healthy peak-minus-mean amplitude 0.963037 C; fever episodes 3; peak 37.891000 C

## Baseline coefficients and residual SD
- `child_1`: a=36.9081481922, b=-0.322878435168, c=-0.152830794941, d=-0.189991375685, residual_sd=0.103000111767, train_days=7, n_train=336
- `child_2`: a=36.829230059, b=-0.295356963405, c=-0.181792786348, d=-0.122059284348, residual_sd=0.105844935665, train_days=7, n_train=336
- `child_3`: a=36.9605604171, b=-0.410441812622, c=-0.25823842254, d=-0.103295001034, residual_sd=0.0998360310262, train_days=7, n_train=336
- `child_4`: a=36.5586940315, b=-0.346880385739, c=-0.203364988794, d=-0.147872818375, residual_sd=0.103436374899, train_days=7, n_train=336
- `child_5`: a=36.6659480505, b=-0.403707476372, c=-0.255164097383, d=-0.123911035569, residual_sd=0.101784054162, train_days=7, n_train=336
- `child_6`: a=36.8989689867, b=-0.343928905266, c=-0.209017091375, d=-0.125096996723, residual_sd=0.104296841854, train_days=7, n_train=336
- `child_7`: a=37.413814316, b=-0.427540666297, c=-0.252041268873, d=-0.121618644078, residual_sd=0.106579758663, train_days=7, n_train=336
- `child_8`: a=37.4964938725, b=-0.419895788902, c=-0.237032289833, d=-0.172778151173, residual_sd=0.100046984062, train_days=7, n_train=336
- `child_9`: a=36.2083177762, b=-0.275250829254, c=-0.163718512879, d=-0.139362662823, residual_sd=0.0995772152461, train_days=7, n_train=336
- `child_10`: a=36.2465876555, b=-0.262052837771, c=-0.132782145343, d=-0.212646087551, residual_sd=0.0991199574571, train_days=7, n_train=336

## Detector constants
- `fixed`:
  - `fixed_fever_c`: 38.0
- `personalized`:
  - `watch_z`: 2.0
  - `watch_min_dev_c`: 0.4
  - `fever_z`: 3.0
  - `fever_min_dev_c`: 0.7
  - `consecutive_readings`: 2
  - `rise_hours`: 2
  - `rise_threshold_c`: 0.5

## Metric definitions
- `fever_episode`: A run of consecutive readings with fever_label == 1 for one child.
- `alert_event`: A run of consecutive readings where the detector state is not Normal.
- `detected_episode`: An alert event overlaps [episode start - 3 hours, episode end].
- `detection_delay_minutes`: First alert in that window minus episode start; negative means before episode.
- `false_alarm`: An alert event that does not overlap an episode window extended by 2 hours after episode end.
- `sensitivity`: Detected episodes / episodes.
- `precision`: Matched alert events / alert events.
- `false_alarms_per_child_per_day`: False alarms / summed child evaluation days.
- `median_detection_delay_minutes`: Median detection delay in minutes.
- `p90_detection_delay_minutes`: 90th percentile detection delay in minutes.

## Cohort results
| detector | child_id | baseline_group | episodes | detected_episodes | missed_episodes | alert_events | matched_alert_events | false_alarms | evaluation_days | false_alarms_per_child_per_day | sensitivity | precision | median_detection_delay_minutes | p90_detection_delay_minutes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fixed | COHORT | cohort | 32 | 25 | 7 | 122 | 52 | 70 | 230.0 | 0.30434782608695654 | 0.78125 | 0.4262295081967213 | 30.0 | 186.00000000000009 |
| personalized_fever_only | COHORT | cohort | 32 | 32 | 0 | 34 | 34 | 0 | 230.0 | 0.0 | 1.0 | 1.0 | 0.0 | 30.0 |
| personalized_watch_or_fever | COHORT | cohort | 32 | 32 | 0 | 41 | 36 | 5 | 230.0 | 0.021739130434782608 | 1.0 | 0.8780487804878049 | -60.0 | -30.0 |

## Per-child results
| detector | child_id | baseline_group | episodes | detected_episodes | missed_episodes | alert_events | matched_alert_events | false_alarms | evaluation_days | false_alarms_per_child_per_day | sensitivity | precision | median_detection_delay_minutes | p90_detection_delay_minutes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| fixed | child_1 | other | 4 | 4 | 0 | 14 | 14 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 60.0 | 174.00000000000003 |
| fixed | child_10 | other | 4 | 0 | 4 | 0 | 0 | 0 | 23.0 | 0.0 | 0.0 |  |  |  |
| fixed | child_2 | other | 2 | 2 | 0 | 2 | 2 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 0.0 | 0.0 |
| fixed | child_3 | other | 2 | 2 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 75.0 | 87.0 |
| fixed | child_4 | other | 3 | 3 | 0 | 5 | 5 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 150.0 | 222.0 |
| fixed | child_5 | other | 3 | 3 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 120.0 | 360.0 |
| fixed | child_6 | other | 4 | 4 | 0 | 11 | 11 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 15.0 | 30.0 |
| fixed | child_7 | other | 4 | 4 | 0 | 31 | 5 | 26 | 23.0 | 1.1304347826086956 | 1.0 | 0.16129032258064516 | 45.0 | 60.0 |
| fixed | child_8 | high_baseline | 3 | 3 | 0 | 51 | 7 | 44 | 23.0 | 1.9130434782608696 | 1.0 | 0.13725490196078433 | -30.0 | 18.000000000000004 |
| fixed | child_9 | low_baseline | 3 | 0 | 3 | 0 | 0 | 0 | 23.0 | 0.0 | 0.0 |  |  |  |
| personalized_fever_only | child_1 | other | 4 | 4 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 15.0 | 30.0 |
| personalized_fever_only | child_10 | other | 4 | 4 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 15.0 | 51.00000000000001 |
| personalized_fever_only | child_2 | other | 2 | 2 | 0 | 2 | 2 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 30.0 | 30.0 |
| personalized_fever_only | child_3 | other | 2 | 2 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 15.0 | 27.0 |
| personalized_fever_only | child_4 | other | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 0.0 | 0.0 |
| personalized_fever_only | child_5 | other | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 30.0 | 30.0 |
| personalized_fever_only | child_6 | other | 4 | 4 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 0.0 | 21.000000000000007 |
| personalized_fever_only | child_7 | other | 4 | 4 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 15.0 | 51.00000000000001 |
| personalized_fever_only | child_8 | high_baseline | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 0.0 | 24.0 |
| personalized_fever_only | child_9 | low_baseline | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | 0.0 | 24.0 |
| personalized_watch_or_fever | child_1 | other | 4 | 4 | 0 | 5 | 4 | 1 | 23.0 | 0.043478260869565216 | 1.0 | 0.8 | -75.0 | -38.99999999999999 |
| personalized_watch_or_fever | child_10 | other | 4 | 4 | 0 | 6 | 5 | 1 | 23.0 | 0.043478260869565216 | 1.0 | 0.8333333333333334 | -90.0 | -69.0 |
| personalized_watch_or_fever | child_2 | other | 2 | 2 | 0 | 2 | 2 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -60.0 | -60.0 |
| personalized_watch_or_fever | child_3 | other | 2 | 2 | 0 | 3 | 2 | 1 | 23.0 | 0.043478260869565216 | 1.0 | 0.6666666666666666 | -45.0 | -33.0 |
| personalized_watch_or_fever | child_4 | other | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -30.0 | -30.0 |
| personalized_watch_or_fever | child_5 | other | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -30.0 | -30.0 |
| personalized_watch_or_fever | child_6 | other | 4 | 4 | 0 | 5 | 5 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -60.0 | -60.0 |
| personalized_watch_or_fever | child_7 | other | 4 | 4 | 0 | 7 | 5 | 2 | 23.0 | 0.08695652173913043 | 1.0 | 0.7142857142857143 | -45.0 | -30.0 |
| personalized_watch_or_fever | child_8 | high_baseline | 3 | 3 | 0 | 3 | 3 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -30.0 | -5.999999999999998 |
| personalized_watch_or_fever | child_9 | low_baseline | 3 | 3 | 0 | 4 | 4 | 0 | 23.0 | 0.0 | 1.0 | 1.0 | -90.0 | -90.0 |

## Test counts
- `data`: 3
- `baseline`: 1
- `detector`: 13
- `backend`: 46

## API endpoints
- `DELETE /live/readings`
- `GET /advice`
- `GET /alerts`
- `GET /children`
- `GET /demo-presets`
- `GET /firebase-messaging-sw.js`
- `GET /health`
- `GET /live/children`
- `GET /live/readings`
- `GET /live/status`
- `GET /message`
- `GET /readings`
- `GET /summary`
- `POST /alert`
- `POST /live/readings`
- `POST /register-token`

## Message templates
- `Watch`: Temperature is rising above this child's usual pattern ({temperature:.1f} C). Keep monitoring. This is not a medical diagnosis.
- `Fever`: Temperature is high ({temperature:.1f} C), well above this child's usual pattern. This is not a medical diagnosis. Consult a doctor if symptoms continue.

## Safety rules
- `medicine_names`: ["paracetamol", "acetaminophen", "ibuprofen", "aspirin", "crocin", "calpol", "dolo", "nurofen"]
- `dose_pattern_units`: ["mg", "ml", "mcg", "drops", "tablet", "tsp", "dose"]
- `named_illnesses`: ["pneumonia", "meningitis", "measles", "influenza", "bronchiolitis", "bronchitis", "tonsillitis", "covid", "flu", "rsv", "sepsis", "diabetes", "appendicitis"]
- `required_disclaimer`: "This is not a medical diagnosis."
- `maximum_words`: 80
- `rejected_formats`: ["URLs", "emojis", "markdown", "HTML"]
- `fever_requirement`: "Advice to contact a doctor."

## Environment variables
- `PORT`: `8001`
- `COOLDOWN_MINUTES`: `30`
- `DATABASE_PATH`: `backend/alerts.db`
- `ALLOWED_ORIGINS`: `http://localhost:8000`
- `ADMIN_TOKEN`: `unset`
- `FIREBASE_CREDENTIALS_JSON`: `unset`
- `GOOGLE_APPLICATION_CREDENTIALS`: `unset`
- `ADVICE_MODE`: `template`
- `ANTHROPIC_API_KEY`: `unset`
- `LLM_MODEL`: `claude-haiku-5-5`
- `LIVE_MIN_READINGS`: `18`
- `LIVE_TRAIN_DAYS`: `3`
- `LIVE_MAX_GAP_HOURS`: `6`

## File tree and purposes
- `app/dashboard.html`: Dashboard markup for live, evaluation, and about views.
- `app/dashboard.js`: Dashboard API calls, replay, charts, and advice rendering.
- `app/index.html`: Existing Firebase Cloud Messaging test page.
- `baseline/baseline.py`: Fits and predicts per-child temperature baselines.
- `baseline/models.json`: Saved baseline coefficients and residual standard deviations.
- `backend/advice.py`: Template/Anthropic advice generation with fallback.
- `backend/safety_checker.py`: Rejects unsafe parent-facing advice output.
- `backend/main.py`: FastAPI routes, health, alert delivery, and static frontend.
- `backend/data_api.py`: Read-only data, metrics, replay, and advice endpoints.
- `backend/live.py`: Live readings, learning, and transition alerts.
- `backend/db.py`: SQLite persistence and admin deletion support.
- `backend/fcm.py`: Firebase credential status and push delivery.
- `backend/security.py`: Local-only or X-Admin-Token DELETE authorization.
- `data/simulator.py`: Seeded synthetic child temperature dataset.
- `data/children.csv`: Thirty days of half-hourly readings for ten children.
- `data/detections.csv`: Fixed and personalized detector states for evaluation.
- `data/results.csv`: Cohort detector metrics.
- `data/results_per_child.csv`: Per-child detector metrics.
- `detector/fixed_detector.py`: Fixed 38 C state detector.
- `detector/personalized_detector.py`: Per-child z-score and rise detector.
- `detector/metrics.py`: Episode, alert, sensitivity, precision, and delay metrics.
- `detector/replay.py`: Sends replay transitions to the alert API.
- `docs/`: Setup, verification, safety, and report documentation.
- `scripts/build_data.py`: Regenerates tracked seeded runtime data.
- `scripts/export_report_numbers.py`: Exports report facts and report assets.
- `scripts/start_demo.ps1`: Starts the local demo servers.
- `render.yaml`: Render build, start, health, and secret configuration.
