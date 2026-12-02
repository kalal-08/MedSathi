import { ApiError } from './errors.js';

export type Check = (v: unknown) => boolean;

export const isText: Check = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 200;
export const isOptionalText: Check = (v) => v === null || (typeof v === 'string' && v.length <= 1000);
export const isBoolean: Check = (v) => typeof v === 'boolean';
export const isCount: Check = (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100000;
export const isUuid: Check = (v) =>
  typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);

/** Returns the body if every field is known and valid. */
export function parseBody(body: unknown, fields: Record<string, Check>, required: string[] = []) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'Body must be a JSON object');
  }
  const entries = Object.entries(body);
  for (const [key, value] of entries) {
    if (!Object.hasOwn(fields, key)) throw new ApiError(400, `Unknown field: ${key}`);
    if (!fields[key](value)) throw new ApiError(400, `Invalid value for ${key}`);
  }
  for (const key of required) {
    if (!Object.hasOwn(body, key)) throw new ApiError(400, `Missing field: ${key}`);
  }
  if (entries.length === 0) throw new ApiError(400, 'Nothing to update');
  return Object.fromEntries(entries) as Record<string, any>;
}

export function idParam(value: unknown): string {
  if (!isUuid(value)) throw new ApiError(404, 'Not found');
  return value as string;
}
