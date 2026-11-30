| # | Cenário | Esperado | Resultado (seed 0) | Passou |
|---|---|---|---|---|
| 1 | Stable patient (control) | No alert at any point. | nunca alertou | 10/10 |
| 2 | Progressive sepsis (pulmonary/urinary source) | Medium risk around t=240, high around t=360. | médio em t=165, alto em t=315 | 10/10 |
| 3 | Progressive sepsis, hypothermic variant | Same scenario with temperature falling from 36.8 to 35.4 (hypothermic sepsis, common in the elderly and associated with worse prognosis). | médio em t=235, alto em t=320 | 10/10 |
| 4 | Acute respiratory failure (pneumonia / COPD exacerbation) | Medium risk around t=120, high around t=240; SpO2 and RR drive the score. | médio em t=105, alto em t=215 | 10/10 |
| 5 | Acute decompensated heart failure / pulmonary oedema | Same pattern as respiratory failure, but afebrile and twice as fast; high risk around t=120. | médio em t=80, alto em t=115 | 10/10 |
| 6 | Occult haemorrhage / hypovolaemic shock (e.g., GI bleeding) | Partial NEWS stays low (max 4) despite shock; only a trend alert (HR +50 bpm in 4 h) catches it. | primeiro alerta em t=215, NEWS2 máx=5 | 10/10 |
| 7 | Atrial fibrillation with rapid ventricular response | Abrupt (not gradual) HR jump with high variability (irregular rhythm); medium risk from the red parameter (HR > 130), alert only after HR is sustained for 15 min. | médio em t=50 (salto em t=35) | 10/10 |
| 8 | Opioid-induced respiratory depression (post-operative) | The only scenario where HR and RR FALL; medium risk around t=120 (RR <= 8), high at the end with hypoxic bradycardia. | médio em t=130, alto em t=None | 3/10 |
| 9 | Motion artefact (false alarm) | No alert: each spike lasts a single sample and must be rejected by the signal-quality / persistence check. | nunca alertou | 10/10 |
| 10 | Transient fever (post-op / transfusion reaction) | Stays low risk throughout (max score 2); must not escalate. | nunca alertou | 10/10 |
| 11 | Sepsis responding to treatment | Rises to high risk around t=300 and the alert must de-escalate on its own as vitals normalise. | médio em t=180, alto em t=260, final=baixo | 10/10 |
| 12 | Signal loss (loose sensor / battery) | Dashboard shows 'no signal' (not a clinical alert); missing values must never become zero. | 'sem sinal' em 12 leituras, sem alerta clínico | 10/10 |

**Total: 113/120 execuções (12 cenários × 10 sementes de ruído).**
