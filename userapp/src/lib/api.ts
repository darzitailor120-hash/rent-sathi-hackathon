import type { ApiError } from "@rentsathi/shared";

const configuredUrl = process.env.NEXT_PUBLIC_API_URL;
export const API_URL = !configuredUrl || /^https?:\/\/(localhost|127\.0\.0\.1):4000\/api\/v1\/?$/.test(configuredUrl)
  ? "/api/v1"
  : configuredUrl;

export function catalogSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(6000)]);
}

export class ApiRequestError extends Error {
  constructor(public status: number, public body: ApiError | null) {
    super(body?.message ?? `Request failed (${status})`);
  }
}

/** All requests use the HttpOnly session cookie; nothing auth-related is kept in browser storage. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const timeout = init?.method && init.method !== "GET" ? undefined : AbortSignal.timeout(10000);
  const signal = timeout && init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout ?? init?.signal;
  const res = await fetch(`${API_URL}${path}`, {
    signal,
    ...init,
    credentials: "include",
    headers,
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiRequestError(res.status, body);
  return body as T;
}
