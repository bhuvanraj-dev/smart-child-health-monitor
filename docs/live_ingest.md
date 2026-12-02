# Live reading ingestion

The live API is a pilot data-entry path that runs beside the simulated detector;
it does not modify the simulation dataset, thresholds, or results. Use a
pseudonymous id, get consent, and do not use this as a medical device.

## Send one reading

Start the backend from the repository root:

```powershell
uvicorn backend.main:app --reload --port 8001
```

Send a JSON request to `POST /live/readings`:

```json
{
  "child_id": "live_1",
  "temperature_c": 37.1,
  "timestamp": "2026-11-13T10:30:00+00:00",
  "source": "thermometer_manual",
  "note": "Optional context"
}
```

`child_id` accepts 1–30 letters, digits, or underscores. Temperature must be
34.0–42.0 C. `timestamp` is optional and defaults to the current UTC time; a
timestamp more than five minutes in the future or another reading for the same
child within one minute is rejected. `source` is `thermometer_manual`, `device`,
or `script`; `note` is optional. The response includes the stored reading, the
fixed and personalized evaluation, and any alert delivery results.

`GET /live/readings?child_id=live_1&days=14` returns recent readings.
`GET /live/status?child_id=live_1` reports learning progress and current states.
`GET /live/children` lists ids that have live readings. For privacy, use
`DELETE /live/readings?child_id=live_1` to remove that child's live readings,
learned baseline, related alerts, and push registration.

## Baseline and alert behavior

The personalized state remains `Learning` until at least 18 readings cover
three distinct calendar days and three different hours of day. The baseline
then uses the existing baseline fitter on the child's first three calendar
days. Environment variables `LIVE_MIN_READINGS` and `LIVE_TRAIN_DAYS` change
those defaults. Fitted live models are kept separately in the ignored file
`backend/live_models.json` and are not refit automatically.

Live readings are sparse, so the live detector adapts the simulation detector's
consecutive rule to mean the latest two readings are no more than six hours
apart (configurable with `LIVE_MAX_GAP_HOURS`). Rate of rise compares the latest
two readings when they are within three hours and scales the change to the
simulation detector's two-hour threshold. The fixed rule is 38.0 C. Alert
messages, backend delivery, and the per-child/per-level cooldown use the
existing alert pipeline.

## Device or phone bridge

A device gateway or consented phone bridge can POST each new reading to
`/live/readings` over HTTPS with the JSON fields above, using a distinct
pseudonymous child id and `source: "device"` (or `"script"` for a bridge).
Keep credentials and transport security in the gateway; do not put backend or
Firebase credentials in browser code. The optional timestamp should be an ISO
8601 value with timezone information.

