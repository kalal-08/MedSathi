import { getToken, tokenRejected } from './auth';

export type Medication = {
  id: string;
  name: string;
  generic_name: string | null;
  strength: string | null;
  form: string | null;
  instructions: string | null;
  fda_set_id: string | null;
  stock_qty: number;
  refill_threshold: number;
  active: boolean;
};

export type Schedule = {
  id: string;
  medication_id: string;
  time_of_day: string;
  days_of_week: number[];
  dose_qty: number;
  with_food: boolean;
  source: 'manual' | 'agent';
};

export type Drug = { name: string; generic_name: string | null; set_id: string };

export type Profile = {
  full_name: string;
  role: 'patient' | 'caregiver';
  theme: 'light' | 'dark' | 'system';
  high_contrast: boolean;
  text_scale: number;
};

export async function api<T = void>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, {
      method,
      signal,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error('Cannot reach MedSathi. Check your internet connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.status === 401) tokenRejected();
  if (!res.ok) throw new Error(data?.error?.message ?? 'Something went wrong. Try again.');
  return data as T;
}
