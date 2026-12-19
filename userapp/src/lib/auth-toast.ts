"use client";

import { toast } from "sonner";

const id = "auth";

/**
 * Runs an auth request and shows its result as one toast (success or error); the submit button shows the spinner.
 * Sharing one id means repeated submits replace the toast instead of stacking.
 * Returns whether the work succeeded.
 */
export async function withAuthToast(work: () => Promise<unknown>, text: { success: string }, onError: (error: unknown) => string) {
  toast.dismiss(id);
  try {
    await work();
    toast.success(text.success, { id });
    return true;
  } catch (error) {
    toast.error(onError(error), { id });
    return false;
  }
}

/** For form checks that fail before anything is sent: the fields show the details. */
export function invalidToast(message: string) {
  toast.error(message, { id });
}
