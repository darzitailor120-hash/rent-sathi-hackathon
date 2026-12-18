"use client";

import { useId } from "react";
import { DayPicker, type DateRange } from "react-day-picker";
import { enGB } from "date-fns/locale";
import type { Locale } from "@rentsathi/shared";
import "react-day-picker/style.css";
import "./date-range.css";

const dayLabels = {
  en: { previous: "Previous month", next: "Next month", month: "Month" },
  ur: { previous: "پچھلا مہینہ", next: "اگلا مہینہ", month: "مہینہ" },
};

export function DateRangePicker({ locale, title, value, defaultMonth, today, onChange }: {
  locale: Locale;
  title: string;
  value?: DateRange;
  defaultMonth?: Date;
  today?: Date;
  onChange: (range: DateRange | undefined) => void;
}) {
  const id = useId();
  const labels = dayLabels[locale];
  const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-GB", options).format(date);
  return <section aria-labelledby={id} className="min-w-0">
    <h3 id={id} className="mb-2 text-sm font-semibold text-muted">{title}</h3>
    <DayPicker mode="range" dir={locale === "ur" ? "rtl" : "ltr"} locale={enGB}
      formatters={{
        formatCaption: (date) => format(date, { month: "long", year: "numeric" }),
        formatWeekdayName: (date) => format(date, { weekday: "short" }),
      }}
      labels={{
        labelPrevious: () => labels.previous, labelNext: () => labels.next, labelNav: () => labels.month,
        labelDayButton: (date) => format(date, { dateStyle: "full" }),
      }}
      selected={value} defaultMonth={defaultMonth} today={today} onSelect={onChange} className="foundation-calendar" />
  </section>;
}
