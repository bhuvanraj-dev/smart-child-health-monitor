import pandas as pd

from detector.replay import replay


def test_replay_sends_only_alert_state_changes_with_frozen_payload():
    timestamps = pd.date_range("2026-10-08", periods=8, freq="30min")
    rows = pd.DataFrame(
        {
            "child_id": "child_4",
            "timestamp": timestamps,
            "temperature_c": [37.1, 37.6, 37.7, 38.4, 38.5, 37.3, 38.2, 37.2],
            "fever_label": [0, 0, 0, 1, 1, 0, 1, 0],
            "fixed_state": [
                "Normal",
                "Normal",
                "Normal",
                "Fever",
                "Fever",
                "Normal",
                "Fever",
                "Normal",
            ],
            "personalized_state": [
                "Normal",
                "Watch",
                "Watch",
                "Fever",
                "Fever",
                "Normal",
                "Fever",
                "Normal",
            ],
            "personalized_score": [0.0, 2.1, 2.2, 3.2, 3.4, 0.1, 3.1, 0.0],
        }
    )
    sent_payloads = []

    def fake_post(payload):
        sent_payloads.append(payload)
        return {"sent": True, "reason": "Push notification sent."}

    summary = replay(
        rows,
        child="child_4",
        as_child="child_1",
        detector="personalized",
        days=1,
        post_alert=fake_post,
    )

    assert [payload["level"] for payload in sent_payloads] == [
        "Watch",
        "Fever",
        "Fever",
    ]
    assert all(
        set(payload) == {
            "child_id",
            "level",
            "temperature",
            "message",
            "timestamp",
        }
        for payload in sent_payloads
    )
    assert all(payload["child_id"] == "child_1" for payload in sent_payloads)
    assert sent_payloads[0]["temperature"] == 37.6
    assert "not a medical diagnosis" in sent_payloads[0]["message"]
    assert summary["alerts_sent"] == {"Watch": 1, "Fever": 2}


def test_replay_counts_backend_cooldown_responses():
    rows = pd.DataFrame(
        {
            "child_id": ["child_4", "child_4"],
            "timestamp": pd.date_range("2026-10-08", periods=2, freq="30min"),
            "temperature_c": [38.1, 38.2],
            "fever_label": [1, 1],
            "fixed_state": ["Fever", "Fever"],
            "personalized_state": ["Fever", "Fever"],
        }
    )

    summary = replay(
        rows,
        child="child_4",
        detector="fixed",
        days=1,
        post_alert=lambda payload: {
            "sent": False,
            "reason": "Cooldown active for this child and alert level.",
        },
    )

    assert summary["alerts_sent"] == {}
    assert summary["alerts_blocked_by_cooldown"] == 1


def test_replay_does_not_alert_on_fever_to_watch_transition():
    rows = pd.DataFrame(
        {
            "child_id": ["child_4", "child_4"],
            "timestamp": pd.date_range("2026-10-08", periods=2, freq="30min"),
            "temperature_c": [38.4, 37.7],
            "fever_label": [1, 0],
            "fixed_state": ["Normal", "Normal"],
            "personalized_state": ["Fever", "Watch"],
        }
    )
    sent_payloads = []

    replay(
        rows,
        child="child_4",
        detector="personalized",
        days=1,
        post_alert=lambda payload: sent_payloads.append(payload) or {"sent": True},
    )

    assert [payload["level"] for payload in sent_payloads] == ["Fever"]
