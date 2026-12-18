"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { useI18n } from "./i18n-provider";

const subscribe = () => () => {};

export function ThemeSwitch() {
  const { locale } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const isDark = mounted && resolvedTheme === "dark";
  const next = isDark ? "light" : "dark";
  const label = locale === "ur" ? (isDark ? "روشن تھیم" : "گہری تھیم") : (isDark ? "Use light mode" : "Use dark mode");
  const Icon = isDark ? Sun : Moon;

  return (
    <button type="button" aria-label={label} title={label} disabled={!mounted}
      onClick={() => setTheme(next)} className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-accent hover:text-primary">
      <Icon size={18} aria-hidden />
    </button>
  );
}
