"use client";

import { Globe2 } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";

export function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale } = useI18n();
  const next = locale === "en" ? "ur" : "en";
  const label = next === "ur" ? "اردو" : "English";
  return (
    <button type="button" aria-label={label} title={label} onClick={() => setLocale(next)}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-muted hover:bg-canvas hover:text-primary">
      <Globe2 size={16} aria-hidden />
      <span lang={next} className={compact ? "hidden sm:inline" : undefined}>{label}</span>
    </button>
  );
}
