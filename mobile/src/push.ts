// Push for caregivers (docs/API.md §Internal). Patients only get local reminders (notifications.ts).
import * as Notifications from 'expo-notifications';
import appJson from '../app.json';
import { api } from './api';

export type PushState = 'on' | 'not-allowed' | 'unavailable';

/** False if the user has not allowed notifications. */
export async function allowAlerts(ask: boolean): Promise<boolean> {
  // The server sends to this channel. Android asks for permission only once a channel exists.
  await Notifications.setNotificationChannelAsync('alerts', {
    name: 'Caregiver alerts',
    importance: Notifications.AndroidImportance.MAX,
  });
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || !ask) return current.granted;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Registers this phone for alerts. 'unavailable': offline, or a build without Firebase set up. */
export async function registerForAlerts(ask: boolean): Promise<PushState> {
  try {
    if (!(await allowAlerts(ask))) return 'not-allowed';
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: appJson.expo.extra.eas.projectId });
    await api('/me', 'PATCH', { push_token: data });
    return 'on';
  } catch (err) {
    console.warn('Alerts not set up', err);
    return 'unavailable';
  }
}

/** Before signing out, so the next person on this phone gets no alerts. Gives up quickly when offline. */
export const forgetPushToken = () => api('/me', 'PATCH', { push_token: null }, 4000).catch(() => {});
