import { Router } from 'express';

// Controllers
import telemetryController from '@/entities/telemetry/telemetry.controller';

const router = Router();

router.get("/telemetry/patients", telemetryController.getPatients);
router.get("/telemetry/dashboard/:id", telemetryController.getPatientDashboard);
router.post("/telemetry/reading", telemetryController.postReading);
router.post("/telemetry/reset/:id", telemetryController.postReset);
router.patch("/telemetry/alerts/:id/acknowledge", telemetryController.acknowledgeAlert);

router.get("/health", (req, res) => {
  return res.status(200).send(`AURA-RPM API Funcionando ${new Date().toISOString()}`);
});

export default router  