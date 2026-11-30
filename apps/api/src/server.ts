import { env } from './config/env.js';
import { createApp } from './app.js';
import { pool } from './db/client.js';
import { stopListening } from './lib/events.js';
import { closeAllStreams } from './modules/events/events.routes.js';
import { startEmailWorker, stopEmailWorker } from './modules/email/outbox.js';
import { startSmsWorker, stopSmsWorker } from './modules/sms/outbox.js';
import { startEscalationWorker, stopEscalationWorker } from './modules/cover/escalation.js';
import {
  startAppointmentReminderWorker,
  stopAppointmentReminderWorker,
} from './modules/scheduling/reminders.js';
import {
  startVaccinationReminderWorker,
  stopVaccinationReminderWorker,
} from './modules/vaccination/vaccination.service.js';
import { startNewsWorker, stopNewsWorker } from './modules/news/news.service.js';
import { startRetentionWorker, stopRetentionWorker } from './modules/privacy/retention.js';
import { startDowntimeWorker, stopDowntimeWorker } from './modules/downtime/downtime.service.js';
import { startWaitingWorker, stopWaitingWorker } from './modules/waiting/waiting.service.js';
import {
  startRegistersWorker,
  stopRegistersWorker,
} from './modules/registers/registers.service.js';
import {
  startChargeCaptureWorker,
  stopChargeCaptureWorker,
} from './modules/billing/billing.service.js';
import {
  startSurveillanceWorker,
  stopSurveillanceWorker,
} from './modules/surveillance/surveillance.service.js';
import { logger } from './lib/logger.js';
import { startRemoteWorker, stopRemoteWorker } from './modules/remote/remote.service.js';
import { startDialysisWorker, stopDialysisWorker } from './modules/dialysis/dialysis.service.js';
import { startPromsWorker, stopPromsWorker } from './modules/proms/proms.service.js';
import {
  startAccessReviewsWorker,
  stopAccessReviewsWorker,
} from './modules/accessreviews/accessreviews.service.js';
import {
  startMentalHealthWorker,
  stopMentalHealthWorker,
} from './modules/mentalhealth/mentalhealth.service.js';
import { startLicencesWorker, stopLicencesWorker } from './modules/licences/licences.service.js';
import {
  startSubscriptionsWorker,
  stopSubscriptionsWorker,
} from './modules/subscriptions/subscriptions.service.js';
import { startSepsisWorker, stopSepsisWorker } from './modules/sepsis/sepsis.service.js';
import {
  startInfectionWorker,
  stopInfectionWorker,
} from './modules/infection/infection.service.js';
import {
  startEquipmentWorker,
  stopEquipmentWorker,
} from './modules/equipment/equipment.service.js';
import {
  startScreeningWorker,
  stopScreeningWorker,
} from './modules/screening/screening.service.js';
import {
  startMaternityWorker,
  stopMaternityWorker,
} from './modules/maternity/maternity.service.js';
import {
  startComplaintsWorker,
  stopComplaintsWorker,
} from './modules/complaints/complaints.service.js';
import { startWatchdog, stopWatchdog } from './modules/platform/watchdog.js';
import {
  startNoticeRemindersWorker,
  stopNoticeRemindersWorker,
} from './modules/platform/notices.service.js';
import {
  startOffboardingWorker,
  stopOffboardingWorker,
} from './modules/offboarding/offboarding.service.js';

const app = createApp();
startEmailWorker();
startSmsWorker();
startEscalationWorker();
startAppointmentReminderWorker();
startVaccinationReminderWorker();
startNewsWorker();
startRetentionWorker();
startDowntimeWorker();
startWaitingWorker();
startRegistersWorker();
startComplaintsWorker();
startLicencesWorker();
startSubscriptionsWorker();
startMaternityWorker();
startScreeningWorker();
startSepsisWorker();
startEquipmentWorker();
startInfectionWorker();
startRemoteWorker();
startDialysisWorker();
startMentalHealthWorker();
startPromsWorker();
startAccessReviewsWorker();
startChargeCaptureWorker();
startSurveillanceWorker();
startNoticeRemindersWorker();
startOffboardingWorker();
// Watches the workers above, e-mail, SMS and backups, and alerts the operator (round 2, S2).
startWatchdog();
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Pacient API listening');
});

/** Graceful shutdown: stop accepting connections, finish in-flight requests, close the pool. */
function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  // Long-lived event streams would otherwise keep the server open; clients reconnect elsewhere.
  closeAllStreams();
  stopEmailWorker();
  stopSmsWorker();
  stopEscalationWorker();
  stopAppointmentReminderWorker();
  stopVaccinationReminderWorker();
  stopNewsWorker();
  stopRetentionWorker();
  stopDowntimeWorker();
  stopWaitingWorker();
  stopRegistersWorker();
  stopComplaintsWorker();
  stopLicencesWorker();
  stopSubscriptionsWorker();
  stopMaternityWorker();
  stopScreeningWorker();
  stopSepsisWorker();
  stopEquipmentWorker();
  stopInfectionWorker();
  stopRemoteWorker();
  stopDialysisWorker();
  stopMentalHealthWorker();
  stopPromsWorker();
  stopAccessReviewsWorker();
  stopChargeCaptureWorker();
  stopSurveillanceWorker();
  stopNoticeRemindersWorker();
  stopOffboardingWorker();
  stopWatchdog();
  server.close(() => {
    stopListening()
      .then(() => pool.end())
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled promise rejection');
  process.exit(1);
});
