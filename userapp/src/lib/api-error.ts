import type { ApiError } from "@rentsathi/shared";

export class ApiRequestError extends Error {
  /** `raw` is what the server sent when it was not our JSON error (a proxy page, plain text): shown as is. */
  constructor(public status: number, public body: ApiError | null, raw?: string) {
    super(body?.message ?? (raw?.trim() || `Request failed (${status})`));
  }
}

/**
 * The request got no reply at all (offline, server down or restarting, request timed out).
 * The browser only says "Failed to fetch" here, so the message explains it in plain words.
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    const timedOut = cause instanceof DOMException && cause.name === "TimeoutError";
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    super(offline ? "You're offline. Check your internet connection and try again."
      : timedOut ? "The server is taking too long to respond. Please try again in a moment."
      : "Can't connect to the RentSathi server. It may be restarting or down. Please try again in a moment.");
    this.name = "NetworkError";
    this.cause = cause;
  }
}
