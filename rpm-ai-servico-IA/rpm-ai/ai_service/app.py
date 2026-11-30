"""AI service for the remote patient monitoring prototype.

Run:  uvicorn app:app --port 8000      (interactive docs at http://localhost:8000/docs)

Internal-only service: requests from outside ALLOWED_NETWORKS get 403. Behind Docker port
publishing the client address may be rewritten to the bridge gateway (a private address), so the
compose file must also bind the published port to a private interface (AI_PUBLISH_ADDR).
"""
import ipaddress
import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from rpm.engine import Engine

app = FastAPI(title="RPM deterioration risk service",
              description="Predicts clinical deterioration in the next 4 h from wearable vitals "
                          "(model trained on eICU-CRD Demo) and combines it with partial NEWS2.")
PRIVATE_NETWORKS = "127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7"
LOCAL_ORIGIN_REGEX = (r"^https?://(localhost|127\.0\.0\.1|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}"
                      r"|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?$")
ALLOWED_NETWORKS = [ipaddress.ip_network(n.strip()) for n in
                    (os.getenv("ALLOWED_NETWORKS") or PRIVATE_NETWORKS).split(",") if n.strip()]

app.add_middleware(CORSMiddleware, allow_origin_regex=os.getenv("CORS_ALLOW_ORIGIN_REGEX") or LOCAL_ORIGIN_REGEX,
                   allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.middleware("http")
async def internal_network_only(request: Request, call_next):
    try:
        ip = ipaddress.ip_address(request.client.host if request.client else "")
    except ValueError:
        ip = None
    if ip is None or not any(ip in net for net in ALLOWED_NETWORKS):
        return JSONResponse({"detail": "forbidden: internal network only"}, status_code=403)
    return await call_next(request)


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
    observations: list[dict] = Field(..., description="FHIR R4 Observation resources (LOINC-coded vitals) "
                                                       "or Bundles of them, as stored by the backend")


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
    resources = []
    for r in body.observations:
        if r.get("resourceType") == "Bundle":
            resources += [e.get("resource", {}) for e in r.get("entry", [])]
        else:
            resources.append(r)
    for o in resources:
        if o.get("resourceType") != "Observation":
            continue
        t = o.get("effectiveDateTime")
        if t is None:
            continue
        # One Observation per vital, or a vital-signs panel carrying the vitals as components.
        for part in [o, *o.get("component", [])]:
            codes = [c.get("code") for c in part.get("code", {}).get("coding", [])]
            vital = next((LOINC[c] for c in codes if c in LOINC), None)
            if vital is not None:
                val = (part.get("valueQuantity") or {}).get("value")  # dataAbsentReason -> None
                rows.setdefault(t, {"time": t})[vital] = val
    if not rows:
        raise HTTPException(422, "no LOINC-coded vital-sign Observations found")
    return engine.assess(body.patient_id, list(rows.values()))
