export interface IngestReadingDTO {
  patientId: string;
  simulatedTime: string; // ISO string (ex: "2026-11-30T10:05:00.000Z")
  heartRate: number | null;
  spo2: number | null;
  respiratoryRate: number | null;
  temperature: number | null;
}

export interface AiPredictionResponse {
  level: "low" | "medium" | "high" | "no_signal";
  risk_score: number | null;
  news2: number | null;
  reasons: string[];
}