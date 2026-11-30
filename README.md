# AURA-RPM — Remote Patient Monitoring & Early Deterioration Detection

AURA-RPM is a functional prototype developed for the **Applied Computing in Medicine** course (2026/2). The system simulates continuous wearable telemetry in general hospital wards and combines partial NEWS2 scoring with a machine learning model to flag early signs of clinical deterioration.

## System Architecture

The repository is split into three independent services that communicate over REST/JSON:

1. **Frontend (`/front`)**: React + TypeScript application (Vite, Tailwind CSS, shadcn/ui). Provides a ward-level patient dashboard, individual patient telemetry timelines, an HL7 FHIR R4 payload inspector, and an IoT wearable simulator.
2. **Backend (`/back`)**: Node.js + Express + Prisma ORM connected to a PostgreSQL database (Neon). Handles telemetry ingestion, builds standardized HL7 FHIR R4 `Bundle` resources using LOINC coding, queries the AI service, and manages clinical alerts.
3. **AI Microservice (`/rpm-ai-servico-IA/rpm-ai/ai_service`)**: Python + FastAPI service running a LightGBM classifier (trained on eICU-CRD Demo data) alongside partial NEWS2 rules and trend detection.

### Data Flow

```text
[IoT Simulator] ──(5-min vitals)──▶ [Express API] ──(2h window)──▶ [FastAPI AI Service]
                                         │                                  │
                                         ▼                                  ▼
                                  [Neon PostgreSQL] ◀──(risk score & NEWS2)─┘
                                         │
                                         ▼
                                [Clinical Dashboard]
```

## Clinical & Interoperability Standards

* **HL7 FHIR R4**: Every incoming reading is encapsulated as a `Bundle` containing an `Observation` resource linked to a pseudonymized patient reference (`Patient/anon-XXX`).
* **LOINC Coding**:
  * `8867-4`: Heart Rate (`/min`)
  * `59408-5`: Oxygen Saturation (`%`)
  * `9279-1`: Respiratory Rate (`/min`)
  * `8310-5`: Body Temperature (`Cel`)
* **Privacy by Design**: Patients are tracked exclusively via pseudonymous codes (`anon-001`, `anon-034`, `anon-078`) without storing personally identifiable information (PII).

## Running Locally

To run the full pipeline, start each service in a separate terminal:

### 1. AI Microservice (Port 8000)

```bash
cd rpm-ai-servico-IA/rpm-ai/ai_service
python -m pip install -r requirements.txt
python -m uvicorn app:app --host 0.0.0.0 --port 8000
```

API documentation is available at `http://localhost:8000/docs`.

### 2. Backend API (Port 3333)

Configure your `.env` file inside `/back` with your PostgreSQL `DATABASE_URL` and `AI_SERVICE_URL="http://localhost:8000"`, then run:

```bash
cd back
npm install
npx prisma db push
npm run dev
```

### 3. Frontend & IoT Simulator (Port 5173)

Configure `VITE_API_URL="http://localhost:3333"` inside `/front/.env`, then run:

```bash
cd front
npm install
npm run dev
```

## Testing Scenarios

Open the **IoT Simulator** (`/simulator`) and the **Dashboard** (`/dashboard`) side by side to observe real-time risk escalation:

* **Progressive Sepsis**: Gradual rise in heart rate, respiratory rate, and temperature with a late SpO₂ drop.
* **Occult Haemorrhage**: Demonstrates AI trend detection when partial NEWS2 scores remain low despite a +50 bpm heart rate increase over 4 hours.
* **Signal Loss**: Verifies null-safe handling (`no_signal`) without triggering false clinical alarms.

## Team

* Rafael Franzon — Frontend, Backend Integration & HL7 FHIR Pipeline
* Everson Santos Araujo  — Clinical Scenarios & Synthetic Telemetry Design
* Igor Martins Keppler — Machine Learning Model & FastAPI Risk Service
