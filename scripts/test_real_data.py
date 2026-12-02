import pandas as pd

from scripts.analyse_real_data import patient_summary, pooled_summary, simulated_episode_summary
from scripts.prepare_real_data import prepare_workbook


def test_prepare_workbook_tiny_units_and_impossible_values(tmp_path):
    input_path = tmp_path / "tiny.xlsx"
    output_path = tmp_path / "real.csv"

    headers = (
        ["Tuberculosis"] * 28
        + ["Non-tubercular bacterial infection"] * 31
        + [f"Dengue fever case {index}" for index in range(1, 17)]
        + ["Non-infectious diseases"] * 28
    )
    temperatures = pd.DataFrame(
        97.7,
        index=range(1440),
        columns=range(103),
    )
    temperatures.iloc[0, 0] = 200.0
    temperatures.iloc[1, 1] = None
    workbook = pd.concat(
        [pd.DataFrame([headers], columns=range(103)), temperatures],
        ignore_index=True,
    )
    with pd.ExcelWriter(input_path, engine="openpyxl") as writer:
        workbook.to_excel(
            writer,
            sheet_name="filtered temp data",
            index=False,
            header=False,
        )

    prepared, missing = prepare_workbook(input_path, output_path)
    assert len(prepared) == 103 * 1440
    assert prepared["patient_id"].drop_duplicates().tolist()[0] == "P001"
    assert prepared["temperature_c"].dropna().between(30.0, 43.0).all()
    assert missing["P002"] == 1


def test_real_summaries_and_simulated_episode_summary():
    real = pd.DataFrame(
        {
            "patient_id": ["P001", "P001", "P002", "P002"],
            "minute": [0, 1, 0, 1],
            "temperature_c": [37.0, 38.2, 37.5, 37.8],
            "group": ["dengue", "dengue", "bacterial", "bacterial"],
        }
    )
    patients = patient_summary(real)
    cohort = pooled_summary(real, "real_cohort", "cohort")
    assert patients.loc[patients["name"] == "P001", "maximum_temperature_c"].iloc[0] == 38.2
    assert cohort["maximum_temperature_c"] == 38.2
    assert cohort["minutes_at_or_above_38"] == 1
    assert cohort["share_reaching_38"] == 0.5

    children = pd.DataFrame(
        {
            "child_id": ["child_1", "child_1", "child_1"],
            "timestamp": ["2026-01-01T00:00:00", "2026-01-01T00:30:00", "2026-01-01T01:00:00"],
            "temperature_c": [37.5, 38.1, 38.3],
            "fever_label": [0, 1, 1],
        }
    )
    episodes = simulated_episode_summary(children)
    episode = episodes.loc[episodes["scope"] == "simulated_episode"].iloc[0]
    assert episode["maximum_temperature_c"] == 38.3
    assert episode["minutes_at_or_above_38"] == 2
