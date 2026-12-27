import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { AuthenticatedRequest } from '../middleware/auth';
import { User } from '../models/User';
import {
  isExpoPushTokenFormat,
  sendUserPushNotification,
} from '../services/pushNotification.service';
import { runDueDateRemindersForAllUsers } from '../services/reminderNotification.service';

export const registerPushToken = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  const rawToken = typeof req.body.token === 'string' ? req.body.token.trim() : '';
  const platform =
    typeof req.body.platform === 'string' && req.body.platform.trim()
      ? req.body.platform.trim()
      : 'android';
  const deviceName =
    typeof req.body.deviceName === 'string' ? req.body.deviceName.trim() : '';

  if (!rawToken || !isExpoPushTokenFormat(rawToken)) {
    res.status(400).json({ message: 'Valid Expo push token is required' });
    return;
  }

  try {
    // Remove this device token from any other user record and refresh on current user
    await User.updateMany(
      { _id: { $ne: req.user.id }, 'pushTokens.token': rawToken },
      { $pull: { pushTokens: { token: rawToken } } }
    );

    await User.updateOne(
      { _id: req.user.id },
      { $pull: { pushTokens: { token: rawToken } } }
    );

    await User.updateOne(
      { _id: req.user.id },
      {
        $push: {
          pushTokens: {
            token: rawToken,
            platform,
            deviceName,
            updatedAt: new Date(),
          },
        },
      }
    );

    res.status(200).json({ success: true, token: rawToken });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Failed to register push token' });
  }
};

export const unregisterPushToken = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  const rawToken =
    typeof req.body?.token === 'string'
      ? req.body.token.trim()
      : typeof req.query?.token === 'string'
        ? req.query.token.trim()
        : '';

  try {
    if (rawToken) {
      await User.updateOne(
        { _id: req.user.id },
        { $pull: { pushTokens: { token: rawToken } } }
      );
    } else {
      await User.updateOne({ _id: req.user.id }, { $set: { pushTokens: [] } });
    }

    res.status(200).json({ success: true });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Failed to remove push token' });
  }
};

export const sendTestPushNotification = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  try {
    const result = await sendUserPushNotification({
      userId: req.user.id,
      type: 'system',
      title: 'Fintro Push Notifications Active',
      body: 'You will receive alerts for 70%+ budget limits, upcoming EMIs, and bills.',
      channelId: 'default',
      data: { route: '/module/settings' },
    });

    if (!result.sent) {
      res.status(400).json({
        success: false,
        message:
          result.reason === 'no_push_tokens'
            ? 'No registered push token found for this account yet. Open the app on a physical device build with notifications enabled.'
            : 'Unable to dispatch test push notification.',
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: 'Test push notification sent!',
      ticketsCount: result.ticketsCount ?? 1,
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Failed to send test push notification' });
  }
};

export const runScheduledReminders = async (
  req: Request,
  res: Response
): Promise<void> => {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret =
    typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';

  let authorized = false;

  if (cronSecret && (bearerToken === cronSecret || headerSecret === cronSecret)) {
    authorized = true;
  } else if (bearerToken) {
    try {
      const decoded = jwt.verify(
        bearerToken,
        process.env.JWT_ACCESS_SECRET || 'super_secret_access_key_123_abc_xyz'
      ) as { id: string; role: string };
      if (decoded.role === 'admin') {
        authorized = true;
      }
    } catch {
      authorized = false;
    }
  }

  if (!authorized) {
    res.status(401).json({ message: 'Unauthorized reminder trigger' });
    return;
  }

  try {
    const summary = await runDueDateRemindersForAllUsers();
    res.status(200).json({ success: true, ...summary });
  } catch (error: any) {
    res.status(500).json({ message: error.message || 'Failed to run due date reminders' });
  }
};
