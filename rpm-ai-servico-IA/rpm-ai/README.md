# AI component: deterioration risk service

Part of the *AI-Assisted Remote Patient Monitoring* prototype. This folder holds the AI / data-science
block: a model that predicts clinical deterioration in the next 4 hours from the four wearable vitals
(heart rate, respiratory rate, SpO2, temperature), combined with a partial NEWS2 and an HR trend rule,
served as a REST API that the app calls.

```
ai_service/     the REST service (FastAPI) + trained model  ← this is what the app talks to
  app.py            endpoints /predict, /predict/fhir, /health
  rpm/pipeline.py   signal cleaning (SQI), partial NEWS2, features  (shared with training)
  rpm/engine.py     combines model + NEWS2 + trend, persistence/hysteresis, alert reasons
  model/            trained LightGBM model + thresholds
training/
  train.py          builds the dataset from eICU-CRD Demo, trains, evaluates vs NEWS2
  results/          metrics.json, roc_pr.png, scenario_results.md
tests/
  run_scenarios.py  replays the 11 clinical scenarios (+ hypothermic variant) through the engine
  clinical_scenarios.json
```

## Run the service

With Docker (recommended):
```
cd ai_service
docker compose up --build
```
Without Docker (Python 3.11+):
```
cd ai_service
pip install -r requirements.txt
uvicorn app:app --port 8000
```
Open **http://localhost:8000/docs** to try it in the browser (click `POST /predict` → *Try it out* → *Execute*).

**Internal network only.** The service answers only clients from `ALLOWED_NETWORKS` (default: loopback
and private ranges; anything else gets 403), CORS accepts only localhost/private-network origins
unless `CORS_ALLOW_ORIGIN_REGEX` says otherwise, and Docker publishes the port on `AI_PUBLISH_ADDR`
(default `127.0.0.1`). Copy `ai_service/.env.example` to `ai_service/.env` to change them; without
Docker, export the same variables before `uvicorn`.

## How the app calls it

`POST http://localhost:8000/predict` every time a new reading arrives for a patient, sending the
**last 2 hours** of that patient (one reading every 5 minutes of *simulated clinical time*):

```json
{"patient_id": "anon-001",
 "readings": [
   {"time": "2026-11-30T19:35:00Z", "hr": 108, "rr": 23, "spo2": 94, "temp": 38.5},
   {"time": "2026-11-30T19:40:00Z", "hr": 110, "rr": 24, "spo2": null, "temp": 38.6}
 ]}
```

Response:
```json
{"patient_id": "anon-001", "level": "high", "risk_score": 0.87, "news2": 8,
 "reasons": ["Abnormal RR (27/min)", "Low SpO2 (90%)", "Abnormal HR (113 bpm)"],
 "drivers": {"model": "medium", "news2": "high", "hr_trend": false},
 "discarded_readings": 0, "missing": []}
```

| field | meaning |
|---|---|
| `level` | `low` / `medium` / `high` (clinical alert) or `no_signal` (fewer than 3 vitals reporting, or under 15 min of data: **not** a clinical alert) |
| `risk_score` | model risk score 0–1 for deterioration in the next 4 h (a ranking score, not a calibrated probability) |
| `news2` | partial NEWS2 (4 vitals only) at the latest reading |
| `reasons` | up to 3 human-readable reasons for the alert (empty when `low`) |
| `drivers` | which component is raising the level: model, NEWS2 band, HR trend |
| `discarded_readings` | readings rejected by the signal-quality filter in the window |
| `missing` | vitals with no reading at the latest time point; with 1 missing the tier is still computed from the other 3 and `reasons` ends with "Not reporting: …" |

Rules for the caller:
- **`time` is simulated time**, 5 minutes apart, even if the simulator sends a reading every second.
- **A missing value is `null`, never `0`.**
- Send the whole 2 h window on every call; the service keeps no state.
- `POST /predict/fhir` accepts the same thing as FHIR R4 resources: one `Observation` per vital, a
  vital-signs panel `Observation` with the vitals as components, or a `Bundle` of them (LOINC
  8867-4, 9279-1, 59408-5, 8310-5), so the app can forward exactly what it stores.

## How the level is decided

1. **Signal quality (SQI):** out-of-range values are dropped and each vital is passed through a
   median-of-3 filter, so a single-sample spike (motion artefact) never reaches the score.
2. Three detectors run on every 5-minute point of the window:
   - **ML model** (LightGBM, 55 features over 1 h and 2 h windows: mean, min, max, SD, slope,
     missingness, plus partial NEWS2 sub-scores) → `medium` above the validation threshold, `high` above
     the high-precision threshold;
   - **partial NEWS2 band:** 0–4 low, 5–6 or any single red parameter medium, ≥7 high;
   - **HR trend:** HR up ≥25 bpm across the 2 h window → at least medium (catches haemorrhage, where
     NEWS2 stays low).
3. The point's level is the highest of the three. **Persistence/hysteresis:** the reported level only
   rises after 15 min sustained above it and only falls after 15 min sustained below it.

## Model and evaluation (eICU-CRD Demo v2.0.1)

- **Data:** 2,288 ICU stays with usable vitals; 5-min vitals from `vitalPeriodic`, temperature
  complemented with nurse-charted values from `nurseCharting` (only 7% of `vitalPeriodic` rows have
  temperature).
- **Label:** deterioration in the next 4 h = onset of partial NEWS2 ≥7 sustained for 30 min, or death in
  the unit. Points where the patient is already deteriorated are excluded. One prediction point per hour:
  129,498 points, 2.0% positive.
- **Split by patient:** 70% train (20% of it held out to choose thresholds), 30% test (687 stays). No
  patient appears in both.

| Test set (687 patients) | Model | Partial NEWS2 |
|---|---|---|
| AUROC (95% CI, patient bootstrap) | **0.86** (0.84–0.88) | 0.81 (0.78–0.84) |
| AUPRC (prevalence 1.8%) | **0.15** (0.12–0.20) | 0.10 (0.08–0.13) |
| Sensitivity at the clinical trigger* | **68%** | 61% |
| False alerts per patient-day* | **3.4** | 4.6 |
| Mean warning before the event* | 2.3 h | 2.3 h |

\* NEWS2 trigger = score ≥5 or any red parameter; model threshold chosen on the validation patients to
match that sensitivity. Alerts counted on hourly evaluations, before the persistence rule.

Reproduce: `python training/train.py --data <folder with the three .csv.gz files>` (≈2 min).

## Scenario tests

`python tests/run_scenarios.py --seeds 10` replays each clinical scenario 10 times with different noise,
calling the engine once per new reading exactly as the app does. Result: **113/120 runs as expected**
(details in `training/results/scenario_results.md`). The only miss is opioid respiratory depression,
which reaches `medium` on time but the score hits 7 only in the last minutes of the 3 h scenario, so the
15-min persistence rule fires `high` after the scenario ends; with the plateau extended to 210 min it
reaches `high` in 10/10 runs.

## Privacy

The service receives only a pseudonymous `patient_id` and vital signs: no name, document number or date
of birth. It stores nothing and is reachable only from the internal network (see *Run the service*). The training data (eICU-CRD Demo) is de-identified and openly licensed
(ODbL).

## Data citation

Johnson, A., Pollard, T., Badawi, O., & Raffa, J. (2021). eICU Collaborative Research Database Demo
(version 2.0.1). PhysioNet. https://doi.org/10.13026/4mxk-na84
