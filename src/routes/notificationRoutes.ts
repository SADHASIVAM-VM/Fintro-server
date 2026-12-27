import { Router } from 'express';
import {
  registerPushToken,
  runScheduledReminders,
  sendTestPushNotification,
  unregisterPushToken,
} from '../controllers/notificationController';
import { authenticate } from '../middleware/auth';

const router = Router();

router.post('/push-token', authenticate, registerPushToken);
router.delete('/push-token', authenticate, unregisterPushToken);
router.post('/test', authenticate, sendTestPushNotification);
router.get('/run-reminders', runScheduledReminders);
router.post('/run-reminders', runScheduledReminders);

export default router;
