import prisma from "@/prisma";
import { AppError } from "@/lib/errors/AppError";
import type { IngestReadingDTO, AiPredictionResponse } from "./telemetry.dto";

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://localhost:8000";

const listPatients = async () => {
  return prisma.patient.findMany({
    orderBy: { code: "asc" },
  });
};

const acknowledgeAlert = async (alertId: string) => {
  return prisma.alert.update({
    where: { id: alertId },
    data: { acknowledged: true },
  });
};

// Monta o recurso HL7 FHIR R4 Observation (para salvar e exibir no dashboard)
const buildFhirPayload = (patientCode: string, dto: IngestReadingDTO) => ({
  resourceType: "Bundle",
  type: "collection",
  timestamp: dto.simulatedTime,
  entry: [
    {
      resource: {
        resourceType: "Observation",
        status: "final",
        subject: { reference: `Patient/${patientCode}` },
        effectiveDateTime: dto.simulatedTime,
        component: [
          { code: { coding: [{ system: "http://loinc.org", code: "8867-4" }] }, valueQuantity: dto.heartRate !== null ? { value: dto.heartRate, unit: "/min" } : undefined },
          { code: { coding: [{ system: "http://loinc.org", code: "59408-5" }] }, valueQuantity: dto.spo2 !== null ? { value: dto.spo2, unit: "%" } : undefined },
          { code: { coding: [{ system: "http://loinc.org", code: "9279-1" }] }, valueQuantity: dto.respiratoryRate !== null ? { value: dto.respiratoryRate, unit: "/min" } : undefined },
          { code: { coding: [{ system: "http://loinc.org", code: "8310-5" }] }, valueQuantity: dto.temperature !== null ? { value: dto.temperature, unit: "Cel" } : undefined },
        ],
      },
    },
  ],
});

const ingestAndPredict = async (dto: IngestReadingDTO) => {
  const patient = await prisma.patient.findUnique({ where: { id: dto.patientId } });
  if (!patient) throw new AppError("Paciente não encontrado.", 404);

  const currentTime = new Date(dto.simulatedTime);
  const twoHoursAgo = new Date(currentTime.getTime() - 2 * 60 * 60 * 1000);

  // 1. Busca as leituras das últimas 2 horas simuladas
  const history = await prisma.observation.findMany({
    where: {
      patientId: dto.patientId,
      simulatedTime: { gte: twoHoursAgo, lt: currentTime },
    },
    orderBy: { simulatedTime: "asc" },
  });

  // 2. Monta a janela (histórico + leitura atual) para enviar ao Python
  const windowPayload = [
    ...history.map((h) => ({
      time: h.simulatedTime.toISOString(),
      hr: h.heartRate,
      rr: h.respiratoryRate,
      spo2: h.spo2,
      temp: h.temperature,
    })),
    {
      time: currentTime.toISOString(),
      hr: dto.heartRate,
      rr: dto.respiratoryRate,
      spo2: dto.spo2,
      temp: dto.temperature,
    },
  ];

  // 3. Chama o microserviço Python (/predict)
  const aiRes = await fetch(`${AI_SERVICE_URL}/predict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      patient_id: patient.code,
      readings: windowPayload,
    }),
  });

  if (!aiRes.ok) {
    throw new AppError("Falha ao consultar serviço de IA.", 502);
  }

  const prediction = (await aiRes.json()) as AiPredictionResponse;

  // 4. Salva a observação no Neon com o resultado da IA e o JSON FHIR
  const observation = await prisma.observation.create({
    data: {
      patientId: patient.id,
      simulatedTime: currentTime,
      heartRate: dto.heartRate,
      spo2: dto.spo2,
      respiratoryRate: dto.respiratoryRate,
      temperature: dto.temperature,
      news2Score: prediction.news2,
      aiRiskScore: prediction.risk_score,
      riskLevel: prediction.level,
      fhirPayload: buildFhirPayload(patient.code, dto),
    },
  });

  // 5. Atualiza status do paciente e gera alerta se o nível subiu para medium/high
  if (prediction.level !== patient.activeAlert) {
    await prisma.patient.update({
      where: { id: patient.id },
      data: { activeAlert: prediction.level },
    });

    if (prediction.level === "medium" || prediction.level === "high") {
      await prisma.alert.create({
        data: {
          patientId: patient.id,
          level: prediction.level,
          message: prediction.reasons?.join("; ") || `Risco ${prediction.level} detectado`,
        },
      });
    }
  }

  return { observation, prediction };
};

const getDashboardData = async (patientId: string) => {
  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    include: {
      observations: {
        orderBy: { simulatedTime: "asc" }, // Ordem cronológica para os gráficos
        take: 60,
      },
      alerts: {
        orderBy: { createdAt: "desc" },
        take: 15,
      },
    },
  });

  if (!patient) throw new AppError("Paciente não encontrado.", 404);
    return patient;
  };

const resetSimulation = async (patientId: string) => {
  await prisma.$transaction([
    prisma.observation.deleteMany({ where: { patientId } }),
    prisma.alert.deleteMany({ where: { patientId } }),
    prisma.patient.update({ where: { id: patientId }, data: { activeAlert: "low" } }),
  ]);
};



export const TelemetryService = { ingestAndPredict, getDashboardData, resetSimulation, listPatients, acknowledgeAlert };