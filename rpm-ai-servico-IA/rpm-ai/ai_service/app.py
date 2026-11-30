"""AI service for the remote patient monitoring prototype.

Run:  uvicorn app:app --port 8000      (interactive docs at http://localhost:8000/docs)
"""
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from rpm.engine import Engine

app = FastAPI(title="RPM deterioration risk service",
              description="Predicts clinical deterioration in the next 4 h from wearable vitals "
                          "(model trained on eICU-CRD Demo) and combines it with partial NEWS2.")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
engine = Engine(Path(__file__).parent / "model")

LOINC = {"8867-4": "hr", "9279-1": "rr", "59408-5": "spo2", "2708-6": "spo2", "8310-5": "temp"}


class Reading(BaseModel):
    time: str = Field(..., description="Simulated clinical time, ISO 8601, one reading every 5 min")
    hr: Optional[float] = None
    rr: Optional[float] = None
    spo2: Optional[float] = None
    temp: Optional[float] = None


class PredictIn(BaseModel):
    patient_id: str
    readings: list[Reading]

    model_config = {"json_schema_extra": {"example": {
        "patient_id": "anon-001",
        "readings": [
            {"time": "2026-11-30T19:35:00Z", "hr": 108, "rr": 23, "spo2": 94, "temp": 38.5},
            {"time": "2026-11-30T19:40:00Z", "hr": 110, "rr": 24, "spo2": 94, "temp": 38.6},
            {"time": "2026-11-30T19:45:00Z", "hr": 112, "rr": 24, "spo2": 93, "temp": 38.6},
        ]}}}


class FhirIn(BaseModel):
    patient_id: str
    observations: list[dict] = Field(..., description="FHIR R4 Observation resources (LOINC-coded vitals)")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/predict")
def predict(body: PredictIn):
    return engine.assess(body.patient_id, [r.model_dump() for r in body.readings])


@app.post("/predict/fhir")
def predict_fhir(body: FhirIn):
    """Same as /predict, but accepts the FHIR Observations exactly as stored by the app."""
    rows: dict[str, dict] = {}
    for o in body.observations:
        if o.get("resourceType") != "Observation":
            continue
        codes = [c.get("code") for c in o.get("code", {}).get("coding", [])]
        vital = next((LOINC[c] for c in codes if c in LOINC), None)
        t = o.get("effectiveDateTime")
        if vital is None or t is None:
            continue
        val = (o.get("valueQuantity") or {}).get("value")  # absent value (dataAbsentReason) -> None
        rows.setdefault(t, {"time": t})[vital] = val
    if not rows:
        raise HTTPException(422, "no LOINC-coded vital-sign Observations found")
    return engine.assess(body.patient_id, list(rows.values()))
