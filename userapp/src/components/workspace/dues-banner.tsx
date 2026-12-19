"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { Alert } from "@/components/ui";
import { api } from "@/lib/api";
import { fmt, money, useOrg } from "@/lib/owner";
import type { Commission } from "@/lib/ops";

/** Tells the owner when unpaid commission has paused their listings, or is close to doing so. */
export function DuesBanner() {
  const { t } = useI18n();
  const { org } = useOrg();
  const isOwner = org?.role === "OWNER";
  const q = useQuery({ queryKey: ["commission", org?.id], enabled: !!org && isOwner, queryFn: () => api<Commission>(`/owner/organizations/${org!.id}/commission`) });
  const c = q.data;
  if (!c) return null;
  const link = <Link href="/owner/finance#commission" className="font-semibold underline">{t("cm.seeDues")}</Link>;
  if (c.suspendedForDues) {
    return <div className="mb-6"><Alert tone="error"><strong>{t("cm.suspendedTitle")}</strong> {fmt(t("cm.suspendedBody"), { owed: money(c.owed), limit: money(c.dueLimit) })} {link}</Alert></div>;
  }
  if (c.dueLimit > 0 && c.owed > c.dueLimit * 0.75) {
    return <div className="mb-6"><Alert tone="pending">{fmt(t("cm.nearLimit"), { owed: money(c.owed), limit: money(c.dueLimit) })} {link}</Alert></div>;
  }
  return null;
}
