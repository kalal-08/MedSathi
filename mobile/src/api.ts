import { supabase } from './auth';

export async function api<T>(path: string, method = 'GET', body?: unknown, timeoutMs = 60_000): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  let res: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}${path}`, {
      method,
      // Long enough for the API to wake up; without a limit one stuck request would block syncing.
      signal: controller.signal,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Cannot reach MedSathi. Check your internet connection and try again.');
  } finally {
    clearTimeout(timeout);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.message ?? 'Something went wrong. Try again.');
  return json as T;
}
