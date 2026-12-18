"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MeResponse } from "@rentsathi/shared";
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { api, ApiRequestError } from "./api";

/** Current user, or null when signed out. Source of truth is the server session. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    // Signed out is an answer (null), not an error. Anything that does throw is the server being briefly
    // unreachable (a dev restart, a dropped connection), so try again for ~15 s before showing an error.
    retry: 4,
    retryDelay: (n) => Math.min(1000 * 2 ** n, 8000),
    staleTime: 60_000,
    queryFn: async () => {
      try {
        return await api<MeResponse>("/me");
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }
    },
  });
}

export function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["me"] });
}

/** The workspace a signed-in user works in, or null for someone who only rents. */
export function workspaceHome(me: MeResponse | null | undefined) {
  if (!me) return null;
  if (me.platformRoles.includes("ADMIN")) return "/admin";
  if (me.platformRoles.includes("FINANCE")) return "/admin/payouts";
  if (me.platformRoles.includes("SUPPORT")) return "/admin/disputes";
  if (me.memberships.length) return "/owner";
  // Signed up as an owner but hasn't added the business yet.
  return me.accountType === "OWNER" ? "/owner/start" : null;
}

/** Signs in and returns where to go: the page that asked for it, else the user's workspace, else home. */
export function useSignIn() {
  const qc = useQueryClient();
  return async (credentials: { email: string; password: string }, next: string | null) => {
    await api("/auth/login", { method: "POST", body: JSON.stringify(credentials) });
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && !q.isActive() });
    const me = await api<MeResponse>("/me");
    qc.setQueryData(["me"], me);
    return next ? safeNext(next) : workspaceHome(me) ?? "/";
  };
}

/** Copies server field errors onto the form; returns the general message. */
export function applyServerErrors<T extends FieldValues>(e: unknown, setError: UseFormSetError<T>): string {
  if (e instanceof ApiRequestError) {
    for (const [field, msgs] of Object.entries(e.body?.fieldErrors ?? {})) {
      setError(field as Path<T>, { message: msgs[0] });
    }
    return e.body?.message ?? e.message;
  }
  return "Network error. Check your connection and retry.";
}

/** Only allow same-site relative redirects after sign-in. */
export function safeNext(next: string | null) {
  // Browsers read "\\" as "/", so "/\\host" would leave the site just like "//host".
  return next && /^\/(?![/\\])/.test(next) ? next : "/";
}
