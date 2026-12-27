import dayjs from 'dayjs';
import mongoose from 'mongoose';
import type { Expo as ExpoType, ExpoPushMessage } from 'expo-server-sdk';
import { Notification, NotificationType } from '../models/Notification';
import { User } from '../models/User';

type ExpoModule = typeof import('expo-server-sdk');

let cachedExpoModule: Promise<ExpoModule> | null = null;
let expoClient: ExpoType | null = null;

async function getExpoModule(): Promise<ExpoModule> {
  if (!cachedExpoModule) {
    cachedExpoModule = Function('return import("expo-server-sdk")')() as Promise<ExpoModule>;
  }
  return cachedExpoModule;
}

async function getExpoClient(): Promise<{ Expo: ExpoModule['Expo']; client: ExpoType }> {
  const mod = await getExpoModule();
  if (!expoClient) {
    expoClient = new mod.Expo({
      accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
    });
  }
  return { Expo: mod.Expo, client: expoClient };
}

export function isExpoPushTokenFormat(token: string): boolean {
  return /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token.trim());
}

export interface SendPushInput {
  userId: string | mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  channelId?: 'default' | 'budget-alerts' | 'emi-reminders' | 'bill-reminders';
  dedupeKey?: string;
  data?: Record<string, unknown>;
}

export interface SendPushResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
  ticketsCount?: number;
}

export async function sendUserPushNotification(
  input: SendPushInput
): Promise<SendPushResult> {
  const userIdStr = String(input.userId);
  const today = dayjs().format('YYYY-MM-DD');

  if (input.dedupeKey) {
    const existing = await Notification.findOne({
      createdBy: userIdStr,
      dedupeKey: input.dedupeKey,
    })
      .select('_id')
      .lean();
    if (existing) {
      return { sent: false, skipped: true, reason: 'already_notified' };
    }
  }

  const user = await User.findById(userIdStr).select('pushTokens').lean();
  const rawTokens = Array.isArray(user?.pushTokens) ? user.pushTokens : [];

  const { Expo, client } = await getExpoClient();
  const validTokens = Array.from(
    new Set(
      rawTokens
        .map((entry) => entry.token)
        .filter((token) => typeof token === 'string' && Expo.isExpoPushToken(token))
    )
  );

  // Persist dedupe record even if user temporarily has no tokens so we still track state,
  // or only record after checking tokens; recording only when push is dispatched ensures
  // registering a device later still receives alerts for active reminders.
  if (validTokens.length === 0) {
    return { sent: false, skipped: true, reason: 'no_push_tokens' };
  }

  const messages: ExpoPushMessage[] = validTokens.map((to) => ({
    to,
    sound: 'default',
    title: input.title,
    body: input.body,
    channelId: input.channelId ?? 'default',
    priority: 'high',
    data: {
      type: input.type,
      ...(input.data ?? {}),
    },
  }));

  const chunks = client.chunkPushNotifications(messages);
  const invalidTokens: string[] = [];
  let ticketsCount = 0;

  for (const chunk of chunks) {
    try {
      const tickets = await client.sendPushNotificationsAsync(chunk);
      ticketsCount += tickets.length;
      tickets.forEach((ticket, index) => {
        if (
          ticket.status === 'error' &&
          ticket.details?.error === 'DeviceNotRegistered' &&
          chunk[index]?.to
        ) {
          const target = chunk[index].to;
          if (typeof target === 'string') {
            invalidTokens.push(target);
          }
        }
      });
    } catch (error) {
      console.error('[Push] Error sending notification chunk:', error);
    }
  }

  if (invalidTokens.length > 0) {
    await User.updateOne(
      { _id: userIdStr },
      { $pull: { pushTokens: { token: { $in: invalidTokens } } } }
    ).catch((err) => console.error('[Push] Failed pruning invalid tokens:', err));
  }

  await Notification.create({
    type: input.type,
    title: input.title,
    message: input.body,
    date: today,
    isRead: false,
    dedupeKey: input.dedupeKey,
    data: input.data,
    createdBy: userIdStr,
  });

  return { sent: ticketsCount > 0, ticketsCount };
}
