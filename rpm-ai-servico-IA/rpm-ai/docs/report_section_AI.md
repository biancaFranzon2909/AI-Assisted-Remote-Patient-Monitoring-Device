# AI Component: Deterioration Risk Model

## Design

The AI component estimates, every five minutes, the risk that a monitored patient will deteriorate
within the next four hours, using only the four signals a wearable can capture: heart rate (HR),
respiratory rate (RR), peripheral oxygen saturation (SpO2) and body temperature. It is deployed as an
independent REST service (Python, FastAPI) that the application calls with the last two hours of a
patient's readings, either as plain JSON or as HL7 FHIR R4 `Observation` resources coded with LOINC.
The service keeps no state and receives only a pseudonymous identifier.

The alert level (low, medium, high) results from three complementary detectors: (i) a gradient-boosted
tree model (LightGBM) that captures multivariate patterns and trends; (ii) a partial NEWS2, the
early-warning score already used in hospital wards, computed on the four available parameters
(0–4 low; 5–6 or any single parameter scoring 3 medium; ≥7 high); and (iii) a heart-rate trend rule
(rise ≥25 bpm within two hours), which targets conditions such as occult haemorrhage, where the
absence of blood pressure keeps NEWS2 low. The highest of the three defines the level at each time
point.

Two mechanisms address the risks identified in the first stage. Against motion artefacts, out-of-range
values are discarded and each signal passes through a median-of-three filter, so a single anomalous
sample cannot reach the score. Against alarm fatigue, a hysteresis rule raises the level only after it
has been sustained for 15 minutes and lowers it only after 15 minutes below it. Missing readings are
kept as missing (never imputed as zero), and the service reports "no signal" instead of a clinical
alert when a sensor stops transmitting.

## Data and labelling

The model was trained on the eICU Collaborative Research Database Demo (v2.0.1), an openly available,
de-identified subset of more than 2,500 ICU stays from 20 US hospitals. Vitals were taken from the
5-minute `vitalPeriodic` table; because only 7% of those rows contain temperature, it was complemented
with nurse-charted temperature from `nurseCharting`, carried forward for up to four hours. The full
MIMIC-IV and eICU databases proposed in the first stage require credentialed access, which was not
feasible within the project timeline; the demo preserves the same schema and signals.

A deterioration event was defined as the onset of a partial NEWS2 ≥7 sustained for 30 minutes, or
death in the unit. Prediction points were sampled hourly for every stay with at least two hours of
history; points at which the patient was already in a deterioration episode were excluded, so the
model is evaluated only on its ability to anticipate, not to recognise an established event. A point
is positive if an event begins within the following four hours. This produced 129,498 prediction
points from 2,288 stays (2.0% positive). Each point is described by 55 features: the latest value,
mean, minimum, maximum, standard deviation and least-squares slope of each vital over one- and
two-hour windows, the fraction of missing readings, the HR change across the window, and the NEWS2
sub-scores. The same code computes the features during training and in the deployed service,
avoiding training–serving skew.

## Evaluation

Data were split by patient: 70% of stays for training (20% of these held out to set the decision
thresholds) and 30% (687 stays, 40,168 points, 723 positive) for testing. No patient contributes to
more than one partition. The model was compared with the partial NEWS2, the current clinical standard.
Confidence intervals were obtained by bootstrap resampling of patients (200 replicates).

| Metric (test patients) | LightGBM model | Partial NEWS2 |
|---|---|---|
| AUROC (95% CI) | 0.86 (0.84–0.88) | 0.81 (0.78–0.84) |
| AUPRC (95% CI; prevalence 1.8%) | 0.15 (0.12–0.20) | 0.10 (0.08–0.13) |
| Sensitivity at the operating point | 68% | 61% |
| Positive predictive value | 8.0% | 5.5% |
| False alerts per patient-day | 3.4 | 4.6 |
| Mean warning time before the event | 2.3 h | 2.3 h |

At the operating point, NEWS2 triggers at a score ≥5 or any red parameter (the "urgent review"
threshold), and the model threshold was chosen on the validation patients to match that sensitivity.
Under these conditions the model detected more events (68% vs 61%) while producing about 26% fewer false
alerts, with the same warning time of more than two hours. The AUPRC, the more informative metric for
rare events, improved by roughly 50%. The confidence intervals for AUROC touch at their limits, so the
gain in discrimination should be read as consistent but modest. The most important features were the
current NEWS2, the two-hour maximum and mean of RR, and the two-hour mean and variability of SpO2,
which agrees with the clinical literature on RR as an early marker of deterioration.

The complete engine was also tested against eleven clinical scenarios specified by the team (stable
patient, progressive and hypothermic sepsis, respiratory failure, decompensated heart failure,
haemorrhage, atrial fibrillation, opioid-induced respiratory depression, motion artefact, transient
fever, sepsis under treatment and signal loss), each replayed ten times with different noise. The
system behaved as expected in 113 of 120 runs. It raised alerts 15–75 minutes earlier than the
expected NEWS2 timing in the sepsis and respiratory scenarios, caught the haemorrhage case, in which
NEWS2 alone stays low, and stayed silent in the motion-artefact, transient-fever and signal-loss
scenarios. The only deviation was opioid-induced respiratory depression, where the high level arrives
after the end of the three-hour scenario because of the 15-minute persistence rule, an explicit
trade-off between early warning and alarm fatigue.

## Limitations

The model was trained on ICU patients, who are sicker and more closely monitored than the ward and
home-care population targeted by the system, so thresholds would need recalibration before clinical
use. The partial NEWS2 omits blood pressure, level of consciousness and supplemental oxygen, and the
label is itself based on that score, which favours NEWS2-like patterns. Temperature was partly
manually charted rather than continuously measured. The demo dataset is small, and the risk score is
not calibrated as a probability. Future work includes training on the full eICU and MIMIC-IV
databases, adding blood pressure to the wearable, external validation on a ward population, and
probability calibration.
