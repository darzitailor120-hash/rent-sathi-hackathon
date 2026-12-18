"use client";
import { Minus, Plus } from "lucide-react";
import { useI18n } from "./i18n-provider";

/** Minus, number, plus. The number can also be typed, which is quicker for 40 chairs. */
export function Stepper({ label, value, onChange, min = 1, max = 50, disabled }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const { t } = useI18n();
  const set = (n: number) => onChange(Math.max(min, Math.min(max, n || min)));
  return (
    <div role="group" aria-label={label} className="rs-stepper">
      <button type="button" aria-label={`${t("step.less")}: ${label}`} disabled={disabled || value <= min} onClick={() => set(value - 1)}><Minus size={17} aria-hidden /></button>
      <input type="number" inputMode="numeric" aria-label={label} min={min} max={max} value={value} disabled={disabled} onChange={(e) => set(Number(e.target.value))} />
      <button type="button" aria-label={`${t("step.more")}: ${label}`} disabled={disabled || value >= max} onClick={() => set(value + 1)}><Plus size={17} aria-hidden /></button>
    </div>
  );
}
