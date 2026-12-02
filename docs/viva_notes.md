# Viva Notes — Smart Child Health Monitor

These notes describe the current code and its simulated-data evaluation. The
project is a demonstration, not a medical diagnostic system.

## Module explanations

### `data/simulator.py`

This module makes simulated temperature readings every 30 minutes for each
child. It adds a daily temperature rhythm, a small sleep-related adjustment,
random noise, and labeled fever-shaped episodes. The cohort has a fixed seed so
the same inputs produce the same dataset. The first seven days are kept free
of fever labels so they can be used to learn a healthy baseline.

### `baseline/baseline.py`

This module fits one simple baseline model for each child using the first seven
calendar days. The model uses a constant, daily sine and cosine terms, and a
sleep indicator to represent each child's usual temperature pattern. Least
squares chooses the coefficients, and the residual standard deviation
describes typical fitting error. The model is saved to `baseline/models.json`
for the detector to use later.

### `detector/fixed_detector.py`

This is the simple comparison detector. It labels a reading as Fever when the
temperature is at least 38.0 C, and Normal otherwise. It does not account for
the child's usual temperature or use the fever label. Keeping it simple makes
it possible to compare a universal cutoff with personalization.

### `detector/personalized_detector.py`

This detector predicts a child's expected temperature from the saved baseline
and calculates the deviation score in residual-standard-deviation units. It
uses score and minimum-temperature-deviation requirements to identify Watch
and Fever candidates, with two consecutive readings required for the
score-based states. A sufficiently rapid two-hour rise can also produce Watch.
It returns only Normal, Watch, and Fever, and emits readings from day eight
onward.

### `detector/run_detectors.py`

This script loads the simulated dataset and saved child models, then runs the
fixed and personalized detectors. It restricts the evaluation output to
readings after the seven-day training window. It joins the results by child and
timestamp and saves them in `data/detections.csv`. The fever labels in that
file are for later scoring, not detector decisions.

### `detector/metrics.py`

This module evaluates detector states against the simulated fever labels.
Consecutive positive labels form fever episodes, and consecutive active
detector readings form alert events. It reports sensitivity, precision, false
alarms per child-day, and detection-delay percentiles for fixed and two
personalized modes. It also writes per-child metrics and comparison plots.

### `detector/replay.py`

This script reads saved detection rows and sends only transitions into Watch or
Fever to the backend. It can select a source child, a date range, and either
detector; `--as-child` chooses which registered child's token receives the
alert. Dry-run mode prints payloads and does not call the backend. The alert
messages avoid treatment instructions and say that they are not a medical
diagnosis.

### `backend/main.py`

This FastAPI application exposes health, token-registration, alert, and alert
history routes. It validates request fields and timestamps, stores an alert,
then asks the FCM sender to notify the registered browser token. A per-child
and per-level cooldown prevents repeated pushes, and push errors become a
clear `sent: false` response. The backend adds a neutral disclaimer when one is
missing.

### `backend/db.py`

This module creates and accesses the local SQLite tables for browser tokens,
alert history, and push cooldowns. SQL parameters are used for child IDs and
other request values rather than interpolating them into query text. Cooldown
reservations are made in an immediate transaction to avoid duplicate sends
from concurrent requests. Alert history is returned newest first, with the
database ID used to break timestamp ties.

### `backend/fcm.py`

This module reads the Firebase service-account file path from the environment
or `backend/.env`. It initializes the Firebase Admin SDK once, constructs the
notification and its data payload, and sends it to the supplied registration
token. Missing files and Firebase errors are raised so the API can report the
failure instead of claiming the alert was sent.

### `backend/test_backend.py`

These tests use FastAPI's test client and a temporary SQLite database, so they
do not need a real Firebase push. They check health, CORS, token registration,
disclaimer handling, cooldown behavior, failure reporting, and newest-first
history. The suite currently has five passing tests.

### `app/firebase-config.js`

This file provides the web app's Firebase settings and VAPID public key. The
browser and service worker both import this configuration. These values are
filled in locally and are not server service-account credentials. Do not copy
private service-account credentials into this browser file.

### `app/firebase-messaging-sw.js`

This service worker imports the Firebase compatibility SDK and initializes
messaging with the shared web configuration. When a background push arrives,
it displays a browser notification. Its SDK release matches the one used by
the page.

### `app/index.html`

This page asks the browser for notification permission and obtains an FCM
registration token. It sends that token to the backend for `child_1` and
displays the token-registration result. It also polls the alert-history route
and combines saved alerts with foreground messages. Errors are shown on the
page so setup or network failures are visible.

### `data/test_simulator.py`

These tests verify the simulator's CSV columns, half-hour spacing, and
reasonable finite temperature values. They check that the cohort has the
expected number of readings and that the first seven days contain no fever
labels. They also check that the special high-baseline and low-peak child
profiles remain in the intended ranges.

### `baseline/test_baseline.py`

This test creates a dataset with known daily-cycle and sleep coefficients.
After fitting, it checks that least squares recovers those coefficients and
that predictions cover all input rows. It also verifies that exactly seven
days are used for training and that the residual spread is positive.

### `detector/test_detectors.py`

These tests check the fixed 38 C boundary and personalized behavior on normal,
sustained-rise, and one-spike examples. They confirm that the personalized
detector skips its training period. They provide focused examples for the
detector decisions without altering the production thresholds.

### `detector/test_metrics.py`

This test supplies a small hand-built timeline with one labeled episode and
two alert events. It checks episode detection, false alarms, precision,
sensitivity, and detection delay for each evaluated mode. The expected values
make the event-matching rules easier to discuss than a large cohort alone.

### `detector/test_replay.py`

These tests give replay a small table of state transitions and a fake backend
callback. They verify that only transitions are sent and that each payload has
the expected fields and disclaimer. A separate case checks that a backend
cooldown response is counted as blocked rather than treated as success.

## Ten likely guide questions

1. **Why do you need a per-child baseline?**  
   Children can have different normal temperatures and daily patterns. The
   baseline lets the detector compare a reading to that child's own expected
   value instead of relying only on one cohort-wide cutoff.

2. **How is the baseline calculated?**  
   The code uses least squares to fit an intercept, daily sine and cosine
   components, and a sleep-flag coefficient to the child's first seven days.
   The residual standard deviation is retained to scale later deviations.

3. **Why include a fixed detector?**  
   It is a transparent comparator: Fever is any reading at or above 38.0 C.
   Comparing it with the personalized detector shows the effect of using a
   child's baseline on this simulated cohort.

4. **How does the personalized detector decide between Watch and Fever?**  
   It checks the baseline-relative z-score and the absolute deviation against
   separate Watch and Fever constants. Score-based states require two
   consecutive matching readings, while a two-hour rise of at least 0.5 C can
   independently produce Watch.

5. **How do you avoid label leakage?**  
   The baseline fit uses timestamp, temperature, and sleep flag, not
   `fever_label`. Neither detector reads labels, and detector output is limited
   to day eight onward. Metrics use the labels only after detections are saved.

6. **What exactly is a fever episode in your evaluation?**  
   It is a contiguous run of readings whose `fever_label` is 1 for one child.
   The code detects an episode if an active alert is recorded from three hours
   before its start through its end.

7. **What is the difference between sensitivity and precision here?**  
   Sensitivity is detected episodes divided by all labeled episodes. Precision
   is matched alert events divided by all alert events; an event is matched if
   it overlaps an episode window extended two hours after the end.

8. **Why can detection delay be negative?**  
   Delay is the first alert time in the detection window minus the labeled
   episode start. If a personalized Watch alert happens before the label turns
   on, the delay is negative and represents an early warning in this dataset.

9. **How are alerts delivered and protected from repeats?**  
   The browser registers its FCM token with the API. Replay posts transition
   payloads to FastAPI, which stores the alert and sends a push; a SQLite
   cooldown is keyed by child and alert level and defaults to 30 minutes.

10. **What do the current results prove?**  
    They show the expected pattern on this seeded synthetic cohort: fixed
    thresholds create false alarms for high-baseline children and miss the
    below-38 C episodes, while personalized Fever-only detects all labels.
    They do not prove clinical performance or safety on real children.
