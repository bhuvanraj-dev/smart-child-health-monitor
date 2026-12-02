# Implementation Notes

## Data module

The data module creates ten children with thirty days of half-hourly readings.
The simulator uses seed 42 and fixed synthetic profiles for reproducibility.
The first seven days are a healthy baseline-training window.
Generated fever episodes begin after the training window.
The data CSV stores timestamps, temperatures, sleep flags, and fever labels.

## Baseline module

The baseline module converts timestamps into hour-of-day features.
It uses an intercept, sine term, cosine term, and sleep term.
Least squares fits each child from its first seven calendar days.
Residual standard deviation measures healthy training variation.
The saved model JSON allows downstream detectors to reuse fitted coefficients.

## Detector modules

The fixed detector compares temperature with 38 C.
The personalized detector computes deviation from its fitted baseline.
It divides deviation by residual standard deviation to obtain a z-score.
Separate Watch and Fever thresholds require qualifying consecutive readings.
A two-hour rise rule can also create a Watch state.

## Evaluation module

The metrics module turns fever labels into labeled episode runs.
Alert events are consecutive readings outside the Normal state.
Detected episodes require overlap with a window beginning three hours before fever.
False alarms use a matching window that also extends two hours after fever.
The module reports sensitivity, precision, false alarms, and detection delays.

## Alert and API modules

FastAPI serves the API and static dashboard from one process.
SQLite stores tokens, alerts, live readings, and push cooldown reservations.
The alert manager adds the neutral disclaimer to outgoing alert text.
Firebase delivery is optional and reports disabled or missing-token reasons.
DELETE operations require a matching admin token or a localhost-only fallback.

## Advice module

The advice module receives structured data from an already-detected result.
Template advice is the default and uses the detector message templates.
LLM mode sends only structured fields and never detector state decisions.
Anthropic calls have a five-second timeout and one retry.
Safety checks reject unsafe text and return template advice on fallback.

## Dashboard

The dashboard renders replay controls and live-monitoring views.
It calls port 8001 only when hosted at localhost port 8000.
All other deployments use same-origin API URLs.
The Advice card shows text, source badge, disclaimer, and safety details.

## Baseline fit excerpt

```python
training_mask = timestamps < first_day + pd.Timedelta(days=train_days)
training_rows = df_child.loc[training_mask]
features = _design_matrix(training_times, training_rows["sleep_flag"])
temperatures = training_rows["temperature_c"].to_numpy(dtype=float)
coefficients, *_ = np.linalg.lstsq(features, temperatures, rcond=None)
residuals = temperatures - features @ coefficients
residual_sd = max(float(np.std(residuals, ddof=1)), float(np.finfo(float).eps))
```

## Detector rule excerpt

```python
fever_match = score >= FEVER_Z and dev >= FEVER_MIN_DEV
watch_match = score >= WATCH_Z and dev >= WATCH_MIN_DEV
fever_run = fever_run + 1 if fever_match else 0
watch_run = watch_run + 1 if watch_match else 0
if fever_run >= CONSECUTIVE:
    state = "Fever"
elif (watch_run >= CONSECUTIVE) or (pd.notna(rise) and rise >= RISE_THRESHOLD):
    state = "Watch"
```

## Alert state change excerpt

```python
for field, level, detector in transitions:
    if (
        current[field] == level
        and _transitioned(str(previous[field]), str(current[field]))
        and level not in emitted_levels
    ):
        alerts.append(_send_transition_alert(...))
        emitted_levels.add(level)
```

## Cooldown check excerpt

```python
reservation = db.reserve_push_cooldown(
    request.child_id, request.level, COOLDOWN_MINUTES
)
if reservation is None:
    return {"sent": False, "reason": "Cooldown active for this child and alert level."}, alert_id
```

## Safety checker excerpt

```python
if DISCLAIMER.lower() not in lowered:
    failed_checks.append("missing_disclaimer")
if level == "Fever" and not re.search(
    r"\b(?:contact|consult|call|see|speak to)\b.{0,35}\bdoctor\b",
    lowered,
):
    failed_checks.append("fever_doctor_guidance")
if len(re.findall(r"\b[\w'-]+\b", normalized)) > 80:
    failed_checks.append("over_80_words")
```
