# Dashboard UI notes

## Design tokens

- Primary: `#0E6B7A`
- Heading: `#12394A`
- Body text: `#1E3A4A`
- Muted text: `#5B7482`
- Accent: `#5CC8C1`
- Mint: `#E3F6F2`
- Sky: `#E6F2FB`
- Lavender: `#EEF0FB`
- Base: `#F6FBFC`
- Card: `#FFFFFF`
- Border: `#D7E9EE`
- Shadow: `rgba(18,57,74,0.08)`
- Status: Normal `#23794A`, Watch `#B26A00`, Fever `#C0392B`

- Navy: `#1F3864`
- Blue: `#2E5597`
- Teal: `#1B7F8C`
- Background: `#F4F7FB`
- Normal: `#2E7D32`, tint `#EAF4EB`
- Watch: `#B26A00`, tint `#FFF3D6`
- Fever: `#C62828`, tint `#FDEBEC`
- Cards: 12 px radius, soft shadow
- Spacing: 8 px scale
- Font: system font stack

## Views

Parent view provides a slider-based plain-language view. Clinician view provides
window controls, summary tiles, trend chart, sortable alert log, detector rules,
limits, and one-page printing. Compare is the existing replay. Results contains
cohort metrics, tables, charts, and generated robustness/real-data cards. About
contains project information and links to the pilot sensor input.

## Light medical-health background

The fixed decorative layer uses a `F6FBFC` base, mint, sky, aqua and lavender corner
glows, a faint inline-SVG ECG line, a low-opacity bottom wave, and one fading dotted
corner pattern. Mobile removes the ECG and wave and reduces glow coverage. Print
removes the decoration and uses white.

## Report screenshots

- Parent view at 360 px and desktop widths
- Clinician summary with alert chart
- Clinician print preview
- Results metric cards
- Robustness and real-data cards
- About pipeline at desktop and mobile widths
- Presentation mode on Clinician and Results
- Sensor input pilot view with notice
