import dayjs from 'dayjs';
import mongoose from 'mongoose';
import { Emi } from '../models/Emi';
import { Expense } from '../models/Expense';
import { RecurringTransaction } from '../models/RecurringTransaction';
import { RoomBill } from '../models/RoomBill';
import { RoomRent } from '../models/RoomRent';
import { Settings } from '../models/Settings';
import { Subscription } from '../models/Subscription';
import { User } from '../models/User';
import { sendUserPushNotification } from './pushNotification.service';

const BUDGET_MILESTONES = [100, 90, 70] as const;
const EMI_REMINDER_DAYS = new Set([0, 1, 3]);
const BILL_REMINDER_DAYS = new Set([0, 1, 3]);
const RECURRING_REMINDER_DAYS = new Set([0, 1, 2]);

function formatAmount(amount: number, currencyCode?: string): string {
  const symbol = currencyCode === 'USD' || currencyCode === '$' ? '$' : '₹';
  return `${symbol}${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatDuePhrase(daysUntil: number): string {
  if (daysUntil === 0) return 'due today';
  if (daysUntil === 1) return 'due tomorrow';
  return `due in ${daysUntil} days`;
}

function diffDaysFromToday(dateStr: string, todayStart: dayjs.Dayjs): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const parsed = dayjs(dateStr.slice(0, 10)).startOf('day');
  if (!parsed.isValid()) return null;
  return parsed.diff(todayStart, 'day');
}

/**
 * Evaluates the user's overall monthly budget (Settings.budgetLimits)
 * and sends a push alert when spend crosses 70%, 90%, or 100%.
 */
export async function evaluateBudgetAlertsForUser(
  userId: string | mongoose.Types.ObjectId,
  targetMonth = dayjs().format('YYYY-MM')
): Promise<void> {
  const settings = await Settings.findOne({ user: userId }).lean();
  if (!settings || settings.notificationFlags?.budgetAlerts === false) {
    return;
  }

  const limit = Number(settings.budgetLimits) || 0;
  if (limit <= 0) {
    return;
  }

  const monthStart = `${targetMonth}-01`;
  const monthEnd = dayjs(monthStart).endOf('month').format('YYYY-MM-DD');

  const agg = await Expense.aggregate([
    {
      $match: {
        createdBy: new mongoose.Types.ObjectId(String(userId)),
        date: { $gte: monthStart, $lte: monthEnd },
      },
    },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);

  const spent = Number(agg[0]?.total ?? 0);
  if (spent <= 0) return;

  const pct = (spent / limit) * 100;
  const matchedMilestone = BUDGET_MILESTONES.find((m) => pct >= m);
  if (!matchedMilestone) return;

  const roundedPct = Math.round(pct);
  const spentLabel = formatAmount(spent, settings.currency);
  const limitLabel = formatAmount(limit, settings.currency);

  const isExceeded = matchedMilestone >= 100;
  const title = isExceeded
    ? 'Monthly Budget Exceeded'
    : `Budget Alert: ${roundedPct}% Used`;
  const body = isExceeded
    ? `You have spent ${spentLabel} (${roundedPct}%) of your ${limitLabel} monthly budget.`
    : `You have reached ${roundedPct}% (${spentLabel}) of your ${limitLabel} monthly budget.`;

  await sendUserPushNotification({
    userId,
    type: isExceeded ? 'budget_exceeded' : 'budget_warning',
    title,
    body,
    channelId: 'budget-alerts',
    dedupeKey: `budget:overall:${targetMonth}:${matchedMilestone}`,
    data: {
      route: '/module/reports',
      threshold: matchedMilestone,
      percentUsed: roundedPct,
    },
  });
}

/**
 * Checks upcoming EMIs, active subscriptions, unpaid room bills/rent,
 * and active recurring expenses due soon, sending deduplicated push reminders.
 */
export async function runDueDateRemindersForUser(
  userId: string | mongoose.Types.ObjectId
): Promise<{ sent: number; checked: number }> {
  const settings = await Settings.findOne({ user: userId }).lean();
  const emiEnabled = settings?.notificationFlags?.emiReminders !== false;
  const billsEnabled = settings?.notificationFlags?.billReminders !== false;
  const currency = settings?.currency;

  const todayStart = dayjs().startOf('day');
  let sent = 0;
  let checked = 0;

  if (emiEnabled) {
    const emis = await Emi.find({
      createdBy: userId,
      remainingBalance: { $gt: 0 },
    }).lean();

    for (const emi of emis) {
      if ((emi.monthsPaid ?? 0) >= emi.monthsTotal) continue;
      checked += 1;
      const daysUntil = diffDaysFromToday(emi.dueDate, todayStart);
      if (daysUntil === null || !EMI_REMINDER_DAYS.has(daysUntil)) continue;

      const res = await sendUserPushNotification({
        userId,
        type: 'emi_due',
        title: `EMI Reminder: ${emi.loanName}`,
        body: `${formatAmount(emi.monthlyEmi, currency)} EMI for ${emi.loanName} is ${formatDuePhrase(daysUntil)} (${emi.dueDate}).`,
        channelId: 'emi-reminders',
        dedupeKey: `emi:${emi._id}:${emi.dueDate}:${daysUntil}d`,
        data: { route: '/module/loans', entityId: String(emi._id) },
      });
      if (res.sent) sent += 1;
    }
  }

  if (billsEnabled) {
    const [subs, roomBills, roomRents, recurringItems] = await Promise.all([
      Subscription.find({ userId, status: 'active' }).lean(),
      RoomBill.find({ createdBy: userId, isPaid: false }).lean(),
      RoomRent.find({ createdBy: userId, isPaid: false }).lean(),
      RecurringTransaction.find({ userId, isActive: true, type: 'EXPENSE' }).lean(),
    ]);

    for (const sub of subs) {
      checked += 1;
      const daysUntil = diffDaysFromToday(sub.nextBillingDate, todayStart);
      if (daysUntil === null || !BILL_REMINDER_DAYS.has(daysUntil)) continue;

      const res = await sendUserPushNotification({
        userId,
        type: 'bill_due',
        title: `Upcoming Bill: ${sub.name}`,
        body: `${sub.name} (${formatAmount(sub.cost, currency)}) is ${formatDuePhrase(daysUntil)} (${sub.nextBillingDate}).`,
        channelId: 'bill-reminders',
        dedupeKey: `sub:${sub._id}:${sub.nextBillingDate}:${daysUntil}d`,
        data: { route: '/module/subscriptions', entityId: String(sub._id) },
      });
      if (res.sent) sent += 1;
    }

    for (const bill of roomBills) {
      checked += 1;
      const daysUntil = diffDaysFromToday(bill.dueDate, todayStart);
      if (daysUntil === null || !BILL_REMINDER_DAYS.has(daysUntil)) continue;

      const label = bill.type.charAt(0).toUpperCase() + bill.type.slice(1);
      const res = await sendUserPushNotification({
        userId,
        type: 'bill_due',
        title: `Room Bill Due: ${label}`,
        body: `${label} bill of ${formatAmount(bill.amount, currency)} is ${formatDuePhrase(daysUntil)} (${bill.dueDate}).`,
        channelId: 'bill-reminders',
        dedupeKey: `roombill:${bill._id}:${bill.dueDate}:${daysUntil}d`,
        data: { route: '/module/room', entityId: String(bill._id) },
      });
      if (res.sent) sent += 1;
    }

    for (const rent of roomRents) {
      checked += 1;
      const daysUntil = diffDaysFromToday(rent.dueDate, todayStart);
      if (daysUntil === null || !BILL_REMINDER_DAYS.has(daysUntil)) continue;

      const res = await sendUserPushNotification({
        userId,
        type: 'rent_due',
        title: 'Room Rent Reminder',
        body: `Room rent of ${formatAmount(rent.rentAmount, currency)} is ${formatDuePhrase(daysUntil)} (${rent.dueDate}).`,
        channelId: 'bill-reminders',
        dedupeKey: `roomrent:${rent._id}:${rent.dueDate}:${daysUntil}d`,
        data: { route: '/module/room', entityId: String(rent._id) },
      });
      if (res.sent) sent += 1;
    }

    for (const rec of recurringItems) {
      checked += 1;
      const daysUntil = diffDaysFromToday(rec.nextOccurrence, todayStart);
      if (daysUntil === null || !RECURRING_REMINDER_DAYS.has(daysUntil)) continue;

      const res = await sendUserPushNotification({
        userId,
        type: 'bill_due',
        title: `Upcoming Payment: ${rec.name}`,
        body: `Recurring ${rec.name} (${formatAmount(rec.amount, currency)}) is ${formatDuePhrase(daysUntil)} (${rec.nextOccurrence}).`,
        channelId: 'bill-reminders',
        dedupeKey: `recurring:${rec._id}:${rec.nextOccurrence}:${daysUntil}d`,
        data: { route: '/module/subscriptions', entityId: String(rec._id) },
      });
      if (res.sent) sent += 1;
    }
  }

  return { sent, checked };
}

export async function runDueDateRemindersForAllUsers(): Promise<{
  usersProcessed: number;
  notificationsSent: number;
}> {
  const users = await User.find({ 'pushTokens.0': { $exists: true } })
    .select('_id')
    .lean();

  let notificationsSent = 0;
  for (const user of users) {
    try {
      await evaluateBudgetAlertsForUser(user._id);
      const result = await runDueDateRemindersForUser(user._id);
      notificationsSent += result.sent;
    } catch (error) {
      console.error(`[Reminders] Failed for user ${user._id}:`, error);
    }
  }

  return {
    usersProcessed: users.length,
    notificationsSent,
  };
}
