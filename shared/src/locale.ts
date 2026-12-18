export type Locale = "en" | "ur";

export const LOCALE_COOKIE = "rentsathi_locale";
export const readLocale = (value?: string): Locale => value === "ur" ? "ur" : "en";
export const localeDirection = (locale: Locale) => locale === "ur" ? "rtl" : "ltr";
