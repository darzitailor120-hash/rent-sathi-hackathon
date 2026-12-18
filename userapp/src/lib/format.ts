import { cityByName, type Locale } from "@rentsathi/shared";
import { API_URL } from "./api";

/** Paisa → "Rs 3,000". */
export function money(paisa: number) {
  const v = new Intl.NumberFormat("en-PK", { maximumFractionDigits: paisa % 100 ? 2 : 0 }).format(paisa / 100);
  return `Rs ${v}`;
}

const demoPhotos = new Set(["air-cooler-large-bwp", "aluminium-ladder-16ft-lhr", "angle-grinder-lhr", "benq-4k-projector-lhr", "bosch-hammer-drill-lhr", "chairs-50-bwp", "dj-sound-system-lhr", "epson-3500-projector-bwp", "epson-projector-khi", "honda-generator-3kva-bwp", "jbl-partybox-pair-bwp", "led-par-lights-8-bwp", "pedestal-fans-khi", "shamiana-tent-lhr", "smd-led-screen-lhr", "sony-a7iii-kit-lhr", "tripod-manfrotto-lhr", "tripod-screen-100in-bwp", "ups-inverter-khi", "wireless-mic-set-khi"]);

/** API media paths ("/media/…") → absolute URL on the API host. */
export const mediaUrl = (path: string | null, slug?: string) => {
  if (slug && path?.includes("-0000-4000-8000-") && demoPhotos.has(slug)) return `/marketplace/items/${slug}.webp`;
  return path ? `${API_URL}${path}` : null;
};

export function duration(minutes: number, t: (k: "common.hour" | "common.hours" | "common.minutes") => string) {
  if (minutes % 60 === 0) return `${minutes / 60} ${t(minutes === 60 ? "common.hour" : "common.hours")}`;
  return `${minutes} ${t("common.minutes")}`;
}

/** Display title. */
export const titleOf = (item: { titleEn: string; titleUr?: string | null }, locale: Locale = "en") =>
  (locale === "ur" && item.titleUr) || item.titleEn;

export const cityLabel = (city: string, locale: Locale) =>
  locale === "ur" ? cityByName(city)?.nameUr ?? city : city;

/** Fills "{name}" placeholders in a translated string. */
export const fmt = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? `\u2068${vars[k]}\u2069` : `{${k}}`));

/** Branches are all in Pakistan (UTC+5, no daylight saving): times are shown and picked in PKT. */
export const PK_TZ = "Asia/Karachi";
export function pkDateTime(iso: string | Date, locale: Locale = "en") {
  return new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", {
    timeZone: PK_TZ, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  }).format(new Date(iso));
}

/** "YYYY-MM-DD" + hour in Pakistan time → UTC instant. */
export function pkToUtc(date: string, hour: number, minute = 0) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, hour - 5, minute));
}

/** Today's date in Pakistan as "YYYY-MM-DD", plus `days`. */
export function pkToday(days = 0) {
  const local = new Date(Date.now() + 5 * 3_600_000 + days * 86_400_000);
  return local.toISOString().slice(0, 10);
}

/** Minutes → "4 hours" / "2 days". */
export function span(minutes: number, t: (k: "common.hour" | "common.hours" | "common.day" | "common.days") => string) {
  return minutes % 1440 === 0 ? `${minutes / 1440} ${t(minutes === 1440 ? "common.day" : "common.days")}` : `${Math.round(minutes / 6) / 10} ${t(minutes === 60 ? "common.hour" : "common.hours")}`;
}
