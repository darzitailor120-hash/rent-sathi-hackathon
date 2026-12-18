"use client";
import { useI18n } from "../i18n-provider";
import type { MessageKey } from "@/i18n/messages";

const TONE: Record<string, string> = {
  PUBLISHED: "bg-success", APPROVED: "bg-success", CONFIRMED: "bg-success", READY: "bg-success",
  ACTIVE: "bg-info", HELD: "bg-highlight", IN_REVIEW: "bg-highlight", SUBMITTED: "bg-highlight", INSPECTION: "bg-highlight", SETTLING: "bg-highlight",
  REJECTED: "bg-danger", DISPUTED: "bg-danger",
};

/** A quiet dot and the status in words: the text carries the meaning, the colour only helps scanning. */
export function StatusBadge({ status, prefix = "st" }: { status: string; prefix?: "st" | "approval" | "bs" }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${TONE[status] ?? "bg-muted"}`} />{t(`${prefix}.${status}` as MessageKey)}
    </span>
  );
}
