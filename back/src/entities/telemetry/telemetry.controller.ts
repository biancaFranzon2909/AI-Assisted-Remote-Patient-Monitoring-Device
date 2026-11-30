import { errorHandler } from "@/lib/errors/AppError";
import { isUuid } from "@/lib/utils";
import { TelemetryService } from "./telemetry.service";

const postReading = async (req: any, res: any): Promise<void> => {
  const body = req.body ?? {};
  const patientId = body.patientId || body.patient_id;
  const simulatedTime = body.simulatedTime || body.time;
  const { heartRate, spo2, respiratoryRate, temperature, hr, rr, temp } = body;

  if (!patientId || !simulatedTime) {
    res.status(400).json({ error: true, message: "patientId e simulatedTime são obrigatórios." });
    return;
  }

  try {
    const result = await TelemetryService.ingestAndPredict({
      patientId,
      simulatedTime,
      heartRate: heartRate ?? hr ?? null,
      spo2: spo2 ?? null,
      respiratoryRate: respiratoryRate ?? rr ?? null,
      temperature: temperature ?? temp ?? null,
    });
    res.status(201).json({ error: false, data: result });
  } catch (error) {
    errorHandler(res, error, "TelemetryController");
  }
};

const getPatientDashboard = async (req: any, res: any): Promise<void> => {
  const { id } = req.params;
  if (!id) {
    res.status(400).json({ error: true, message: "ID é obrigatório." });
    return;
  }

  try {
    const data = await TelemetryService.getDashboardData(id);
    res.status(200).json({ error: false, data });
  } catch (error) {
    errorHandler(res, error, "TelemetryController");
  }
};

const postReset = async (req: any, res: any): Promise<void> => {
  const { id } = req.params;
  try {
    await TelemetryService.resetSimulation(id);
    res.status(200).json({ error: false, message: "Simulação reiniciada." });
  } catch (error) {
    errorHandler(res, error, "TelemetryController");
  }
};

const getPatients = async (req: any, res: any): Promise<void> => {
  try {
    const patients = await TelemetryService.listPatients();
    res.status(200).json({ error: false, data: patients });
  } catch (error) {
    errorHandler(res, error, "TelemetryController");
  }
};

const acknowledgeAlert = async (req: any, res: any): Promise<void> => {
  const { id } = req.params;
  if (!isUuid(id)) {
    res.status(400).json({ error: true, message: "ID do alerta inválido." });
    return;
  }

  try {
    const alert = await TelemetryService.acknowledgeAlert(id);
    res.status(200).json({ error: false, data: alert });
  } catch (error) {
    errorHandler(res, error, "TelemetryController");
  }
};

export default { postReading, getPatientDashboard, postReset, getPatients, acknowledgeAlert };