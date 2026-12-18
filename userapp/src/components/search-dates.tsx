"use client";

import { useState, type ReactNode } from "react";
import { BOOKING_RULES } from "@rentsathi/shared";
import { useI18n } from "./i18n-provider";
import { Sheet } from "./ui/sheet";
import { Alert, Button } from "./ui";
import { defaultWin, WindowPicker, winRange, type Win } from "./window-picker";

export function selectedWindow(start: string | null, end: string | null): Win | null {
  if (!start || !end) return null;
  const from = new Date(start);
  const until = new Date(end);
  const minutes = (+until - +from) / 60_000;
  if (!Number.isFinite(minutes) || minutes < 60 || minutes > 30 * 1440) return null;
  const local = new Date(+from + 5 * 3_600_000);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours() + local.getUTCMinutes() / 60, minutes };
}

export function SearchDates({ value, onChange, children }: { value: Win | null; onChange: (value: Win | null) => void; children: ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Win>(defaultWin);
  const [invalid, setInvalid] = useState(false);
  return (
    <Sheet title={t("home.date")} closeLabel={t("common.close")} open={open}
      onOpenChange={(next) => {
        if (next) { setDraft(value ?? defaultWin()); setInvalid(false); }
        setOpen(next);
      }} trigger={children}>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (+winRange(draft).start < Date.now() + BOOKING_RULES.leadMinutes * 60_000) { setInvalid(true); return; }
        onChange(draft);
        setOpen(false);
      }}>
        <WindowPicker value={draft} onChange={(next) => { setDraft(next); setInvalid(false); }} />
        {invalid && <Alert tone="error">{t("home.dateError")}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t("search.apply")}</Button>
          <Button variant="ghost" onClick={() => { onChange(null); setOpen(false); }}>{t("home.clearDates")}</Button>
        </div>
      </form>
    </Sheet>
  );
}

