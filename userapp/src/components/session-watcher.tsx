"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { MeResponse } from "@rentsathi/shared";
import { SESSION_ENDED } from "@/lib/api-toast";
import { useI18n } from "./i18n-provider";

/**
 * Listens for the API saying "not signed in" on a request that needed a session.
 * Marks the page signed out and sends the person to sign in, then back to this page afterwards.
 */
export function SessionWatcher() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const router = useRouter();
  const path = usePathname();

  useEffect(() => {
    const onEnded = (event: Event) => {
      if (path.startsWith("/auth")) return;
      const wasSignedIn = !!qc.getQueryData<MeResponse | null>(["me"]);
      // A guest's background read needing a session is the page's business (it shows its own sign-in prompt);
      // only an ended session, or an action a guest tried, sends anyone to sign in.
      const write = (event as CustomEvent<{ write: boolean }>).detail?.write;
      if (!wasSignedIn && !write) return;
      qc.setQueryData(["me"], null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      toast.error(t(wasSignedIn ? "auth.sessionEnded" : "auth.signInFirst"), { id: "auth" });
      const here = `${path}${window.location.search}`;
      router.push(`/auth?mode=login&next=${encodeURIComponent(here)}`);
    };
    window.addEventListener(SESSION_ENDED, onEnded);
    return () => window.removeEventListener(SESSION_ENDED, onEnded);
  }, [path, qc, router, t]);

  return null;
}
