import cron from 'node-cron';
import { sendWeeklyReviewToAllUsers } from '../services/weeklyReview.service';
import { runDueDateRemindersForAllUsers } from '../services/reminderNotification.service';

/**
 * Initializes the Sunday Weekly Review Cron Job & Daily Reminder Scheduler
 * Weekly Review: Sunday 8:00 PM IST
 * Daily EMI / Bill / Budget Reminders: Daily 9:00 AM IST
 */
export const initWeeklyReviewCron = () => {
  const cronExpression = process.env.WEEKLY_REVIEW_CRON || '0 20 * * 0';
  const reminderCronExpression = process.env.DAILY_REMINDER_CRON || '0 9 * * *';
  const timezone = process.env.CRON_TIMEZONE || 'Asia/Kolkata';

  console.log(`[Cron] Initializing Weekly Review Reminder scheduler (${cronExpression}, TZ: ${timezone})...`);

  cron.schedule(
    cronExpression,
    async () => {
      console.log(`[Cron] Sunday Weekly Review trigger executed at ${new Date().toISOString()}`);
      try {
        await sendWeeklyReviewToAllUsers();
      } catch (error: any) {
        console.error('[Cron] Error during weekly review execution:', error.message);
      }
    },
    {
      timezone,
      noOverlap: true,
    }
  );

  cron.schedule(
    reminderCronExpression,
    async () => {
      console.log(`[Cron] Daily Reminder trigger executed at ${new Date().toISOString()}`);
      try {
        const result = await runDueDateRemindersForAllUsers();
        console.log('[Cron] Daily Reminder summary:', result);
      } catch (error: any) {
        console.error('[Cron] Error during daily reminder execution:', error.message);
      }
    },
    {
      timezone,
      noOverlap: true,
    }
  );

  console.log(`[Cron] Weekly Review & Daily Reminder schedulers active (${reminderCronExpression}).`);
};
