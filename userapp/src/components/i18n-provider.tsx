"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { localeDirection, LOCALE_COOKIE, type Locale } from "@rentsathi/shared";
import { messages, type MessageKey } from "@/i18n/messages";
import { ur } from "@/i18n/urdu";

const I18n = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey) => string;
} | null>(null);

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale: Locale }) {
  const [locale, updateLocale] = useState(initialLocale);
  const setLocale = useCallback((next: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.documentElement.dir = localeDirection(next);
    updateLocale(next);
  }, []);
  const t = useCallback((key: MessageKey) => (locale === "ur" ? ur[key] : undefined) ?? messages[key] ?? key, [locale]);

  return <I18n.Provider value={{ locale, setLocale, t }}>{children}</I18n.Provider>;
}

export function useI18n() {
  const context = useContext(I18n);
  if (!context) throw new Error("useI18n outside I18nProvider");
  return context;
}
