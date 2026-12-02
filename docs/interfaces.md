# Frozen interfaces

## Dataset CSV

Columns, in order:

`child_id, timestamp, temperature_c, sleep_flag, fever_label`

- `timestamp` uses ISO 8601 format.
- Each row represents one 30-minute interval.
- `fever_label` is `1` for a true fever episode.

## Dashboard data API

The read-only FastAPI routes expose the generated dataset to the browser
dashboard. Missing source files return HTTP 503 with the pipeline command that
regenerates them.

- `GET /children` returns each `child_id`, the mean temperature of healthy
  (`fever_label == 0`) readings, contiguous fever episode count, baseline
  intercept `baseline_a`, and model `residual_sd`.
- `GET /readings?child_id=child_8&start_day=8&days=7` returns
  `{child_id, residual_sd, readings}`. Each reading contains its ISO timestamp,
  observed temperature, predicted `expected_temp`, baseline-relative `z`,
  fixed and personalized states, and ground-truth `fever_label`. Day 1 is the
  first calendar day in the dataset. `start_day` must be 8–30 and `days` 1–14;
  the window must end by day 30; invalid values return HTTP 422.
- `GET /demo-presets` derives five replay examples from `data/detections.csv`.
  Each preset contains `label`, `child_id`, `start_day`, `days`, and `detector`;
  every window stays within days 8–30.
- `GET /summary` returns `{cohort, per_child}` rows from the existing evaluation
  result files.
- `GET /message?level=Watch&temperature=38.4` and its `/advice` alias return a
  neutral template in a `{message}` object. Only `Watch` and `Fever` levels are
  accepted.

## Detector output

`data/detections.csv` columns, in order:

`child_id, timestamp, temperature_c, fever_label, fixed_state, personalized_state, personalized_score`

- `fixed_state` is `Normal` or `Fever`.
- `personalized_state` is `Normal`, `Watch`, or `Fever`.
- `personalized_score` is the reading's deviation from its fitted baseline in
  residual standard deviations.

Personalized detector thresholds in `detector/personalized_detector.py`:

| Constant | Value | Meaning |
|---|---:|---|
| `WATCH_Z` | 2.0 | Minimum baseline-relative score for a Watch candidate |
| `WATCH_MIN_DEV` | 0.4 C | Minimum temperature deviation for Watch |
| `FEVER_Z` | 3.0 | Minimum baseline-relative score for a Fever candidate |
| `FEVER_MIN_DEV` | 0.7 C | Minimum temperature deviation for Fever |
| `CONSECUTIVE` | 2 readings | Required for score-based Watch/Fever candidates; rapid-rise Watch is separate |
| `RISE_HOURS` | 2 | Look-back interval for the rapid-rise check |
| `RISE_THRESHOLD` | 0.5 C | Minimum two-hour deviation rise for Watch |

## Alert JSON

```json
{"child_id": "...", "level": "Watch", "temperature": 0.0, "message": "...", "timestamp": "..."}
```

`level` is `Watch` or `Fever`; `timestamp` is an ISO 8601 datetime. The backend
adds its neutral disclaimer if the submitted message does not already contain
it. `POST /alert` responds with `sent` and `reason`.
