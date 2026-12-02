# Limitations

- The project uses synthetic temperatures, not clinical observations or real patient outcomes.
- The evaluation is a single seeded simulated cohort with ten children and thirty days.
- The fever labels come from the simulator rather than independent clinical confirmation.
- The fixed 38 C rule and personalized constants are tuned for this dataset and are not clinical thresholds.
- The model uses one temperature signal and does not account for age, symptoms, medication, device error, or behavior.
- Baseline fitting assumes the first seven calendar days are representative healthy readings.
- Half-hourly intervals are fixed for the simulation and may not represent real measurement schedules.
- Negative detection delays can occur because watch or fever events begin before the labeled fever episode.
- Precision and false alarms depend on the episode matching windows defined in the metric code.
- Browser push delivery requires a configured Firebase project, credentials, service worker support, and consent.
- SQLite is suitable for a small demo but may be reset or lost on ephemeral hosting.
- Render free hosting may sleep and its local filesystem may not persist across deployments.
- The LLM advice module depends on a third-party API and exact model availability.
- The safety checker is a deterministic pattern guard, not a clinical safety certification.
- Template fallback and safety fallback do not replace healthcare professional guidance.
- The escalation list is generic and should be checked against current NHS or AAP guidance before publication.
