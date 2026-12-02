# Alert backend

From the repository root, start the API with:

```sh
uvicorn backend.main:app --reload --port 8001
```

Set `GOOGLE_APPLICATION_CREDENTIALS` to the Firebase service-account JSON file
path in the environment or in `backend/.env` before sending push notifications.
The web test page at `http://localhost:8000` registers its FCM token with this API.

The alert cooldown is measured using backend wall-clock time and is configured
with `COOLDOWN_MINUTES` (default: `30`). For a replay demo without cooldown
suppression, set it to `0` in the same terminal before starting the API:

```powershell
$env:COOLDOWN_MINUTES = "0"
uvicorn backend.main:app --reload --port 8001
```

In another terminal, for example, replay the personalized detector:

```powershell
python detector/replay.py --child child_4 --as-child child_1 --detector personalized --days 7 --speed 0
```
