"use client";
import { useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "../i18n-provider";

/** A queue to work through: the list on one side, the open item on the other. Phones show one at a time. */
export function Inbox<T extends { id: string }>({ items, label, row, children }: { items: T[]; label: string; row: (item: T) => ReactNode; children: (item: T) => ReactNode }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<string | null>(null);
  const opened = items.find((i) => i.id === picked);
  const current = opened ?? items[0];
  if (!current) return null;
  return (
    <div className="rs-inbox" data-open={opened ? "" : undefined}>
      <ul aria-label={label}>
        {items.map((i) => (
          <li key={i.id}><button type="button" aria-pressed={i.id === current.id} onClick={() => setPicked(i.id)}>{row(i)}</button></li>
        ))}
      </ul>
      <div key={current.id} className="min-w-0">
        <button type="button" onClick={() => setPicked(null)} className="rs-inbox-back"><ArrowLeft size={17} className="rtl:-scale-x-100" aria-hidden />{t("adm.back")}</button>
        {children(current)}
      </div>
    </div>
  );
}
