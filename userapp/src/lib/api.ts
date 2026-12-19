import { ApiRequestError, NetworkError } from "./api-error";
import { notifyError, notifyStart, notifySuccess } from "./api-toast";

export { ApiRequestError, NetworkError };

const configuredUrl = process.env.NEXT_PUBLIC_API_URL;
export const API_URL = !configuredUrl || /^https?:\/\/(localhost|127\.0\.0\.1):4000\/api\/v1\/?$/.test(configuredUrl)
  ? "/api/v1"
  : configuredUrl;

export function catalogSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(6000)]);
}


/** All requests use the HttpOnly session cookie; nothing auth-related is kept in browser storage. */
/** Every call toasts through lib/api-toast; pass `toast: false` for background calls nobody needs to hear about. */
export async function api<T>(path: string, options?: RequestInit & { toast?: boolean }): Promise<T> {
  const { toast: notify = true, ...init } = options ?? {};
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const timeout = init?.method && init.method !== "GET" ? undefined : AbortSignal.timeout(10000);
  const signal = timeout && init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout ?? init?.signal;
  return send<T>(method, path, notify, () => fetch(`${API_URL}${path}`, {
    signal,
    // API data is never served from the browser cache. This also skips permanent redirects the browser
    // has cached for these URLs (e.g. from another localhost app), which can otherwise loop forever.
    cache: "no-store",
    ...init,
    credentials: "include",
    headers,
  }));
}

/** Runs a request, turns a bad status into ApiRequestError and reports the outcome as a toast. */
export async function send<T>(method: string, path: string, notify: boolean, request: () => Promise<Response>): Promise<T> {
  const live = notify && typeof window !== "undefined";
  // Loader first; the same toast then becomes the success or the error.
  const id = live ? notifyStart(method, path) : undefined;
  try {
    const res = await request().catch((e: unknown) => {
      // A request we cancelled on purpose stays an AbortError; any other failure to get a reply is a NetworkError.
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      // The real cause, for DevTools: the toast can only say "no reply", the console says why.
      console.error(`[api] ${method} ${API_URL}${path} got no reply:`, e);
      throw new NetworkError(e);
    });
    const text = await res.text().catch((e: unknown) => { throw new NetworkError(e); });
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON: keep the raw text for the error */ }
    if (!res.ok) throw new ApiRequestError(res.status, body, body ? undefined : rawMessage(text, res));
    if (live) notifySuccess(method, path, id);
    return body as T;
  } catch (error) {
    if (live) notifyError(method, path, error, id);
    throw error;
  }
}

/** A non-JSON error reply in a form fit to show: short plain text as sent, else the HTTP status line. */
function rawMessage(text: string, res: Response) {
  const plain = text.trim();
  if (plain && plain.length <= 300 && !plain.startsWith("<")) return plain;
  return `${res.status} ${res.statusText}`.trim();
}
