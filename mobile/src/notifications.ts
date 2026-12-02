// One local reminder per pending dose. The reminder's identifier is the dose_event_id.
import * as Notifications from 'expo-notifications';
import { clockTime } from './dates';
import type { Dose } from './db';

const CHANNEL = 'doses';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

// Changes run one at a time, so an older refresh cannot bring back a cancelled reminder.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

/** False if the user has not allowed notifications. */
export async function prepareReminders(ask: boolean): Promise<boolean> {
  // Android 13+ only shows the permission question once a channel exists.
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Dose reminders',
    importance: Notifications.AndroidImportance.MAX,
  });
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || !ask) return current.granted;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Makes the phone's reminders match `load()`. It is read when this change's turn comes. */
export const scheduleReminders = (load: () => Dose[]) =>
  inTurn(async () => {
    const pending = load().filter((d) => d.status === 'pending');
    const wanted = new Set(pending.map((d) => d.dose_event_id));
    for (const { identifier } of await Notifications.getAllScheduledNotificationsAsync()) {
      if (!wanted.has(identifier)) await Notifications.cancelScheduledNotificationAsync(identifier);
    }
    // A reminder that is due but not yet shown is left alone. Reusing an identifier replaces it.
    for (const dose of pending) {
      const date = new Date(dose.scheduled_for);
      if (date.getTime() <= Date.now()) continue;
      const { name, strength } = dose.medication;
      await Notifications.scheduleNotificationAsync({
        identifier: dose.dose_event_id,
        content: {
          title: `Medicine due at ${clockTime(dose.time)}`,
          body: `${[name, strength].filter(Boolean).join(' ')}. Take ${dose.dose_qty}${dose.with_food ? ', with food' : ''}.`,
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL },
      });
    }
  });

export const cancelReminder = (doseEventId: string) =>
  inTurn(async () => {
    await Notifications.cancelScheduledNotificationAsync(doseEventId);
    await Notifications.dismissNotificationAsync(doseEventId);
  });

export const cancelAllReminders = () => inTurn(() => Notifications.cancelAllScheduledNotificationsAsync());
