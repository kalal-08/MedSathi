// Expo push service (https://docs.expo.dev/push-notifications/sending-notifications/).
const URL = 'https://exp.host/--/api/v2/push/send';

export type PushMessage = { to: string; title: string; body: string };
export type PushTicket = { ok: boolean; unregistered: boolean };

export const isPushToken = (v: unknown): v is string => typeof v === 'string' && /^Expo(nent)?PushToken\[.+\]$/.test(v);

/** One ticket per message, in order. Never throws: a failed send is reported as not ok. */
export async function sendPush(messages: PushMessage[]): Promise<PushTicket[]> {
  const failed = () => messages.map(() => ({ ok: false, unregistered: false }));
  try {
    const res = await fetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages.map((m) => ({ ...m, sound: 'default', priority: 'high', channelId: 'alerts' }))),
      signal: AbortSignal.timeout(10_000),
    });
    const json: any = await res.json();
    if (!res.ok || !Array.isArray(json?.data)) {
      console.warn('Push not sent', res.status, JSON.stringify(json?.errors));
      return failed();
    }
    return messages.map((_, i) => {
      const ticket = json.data[i];
      if (ticket?.status !== 'ok') console.warn('Push refused', ticket?.message);
      return { ok: ticket?.status === 'ok', unregistered: ticket?.details?.error === 'DeviceNotRegistered' };
    });
  } catch (err) {
    console.warn('Push not sent', (err as Error).message);
    return failed();
  }
}
