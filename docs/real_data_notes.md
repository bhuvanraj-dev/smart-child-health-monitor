# Real 24-hour temperature data notes

## Source and citation

The data are from "Twenty four hour continuous temperature recordings in patients
presented with Undifferentiated fever", DOI
[10.5281/zenodo.5851966](https://doi.org/10.5281/zenodo.5851966), hosted on Zenodo
as record 5851966. The file used is the 103-patient filtered 24-hour workbook.
This dataset is licensed under **CC BY 4.0**.

Suggested citation: Dakappa and Chakrapani, *Twenty four hour continuous
temperature recordings in patients presented with Undifferentiated fever*,
Zenodo, 2022, DOI 10.5281/zenodo.5851966. Dataset page authors: Pradeepa H D
and Chakrapani M.

Suggested report sentence: "The real-data comparison is descriptive only:
103 continuously recorded, already unwell patients were compared with
simulated fever episodes using the fixed 38.0 C rule; it does not validate
the personalized detector or establish clinical performance."

## What the data contain

The filtered workbook contains 103 continuous 24-hour patient temperature
recordings: 28 tuberculosis, 31 non-tubercular bacterial infections, 16 dengue,
and 28 non-infectious disease cases. The values are Celsius. No ages are given
by the dataset page.

## What it cannot support

- A multi-day baseline, because every patient has only 24 hours.
- Claims about age performance; ages are not stated on the dataset page.
- A specific comparison of tympanic versus other measurement sites.
- Conclusions about people who are healthy or in a general population; these
  patients were already unwell.
- Validation of the personalized detector, which requires multi-day child
  baselines and distinct detector thresholds.
- Clinical evidence or a decision to diagnose or treat illness.
