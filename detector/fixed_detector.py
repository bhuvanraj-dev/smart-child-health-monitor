"""A simple fixed 38 C temperature threshold detector."""

import pandas as pd


def detect(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of the readings with a fixed-threshold state column."""
    result = df.copy()
    result["state"] = result["temperature_c"].ge(38.0).map(
        {True: "Fever", False: "Normal"}
    )
    return result
