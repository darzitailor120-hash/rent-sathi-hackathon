"use client";
import * as Popover from "@radix-ui/react-popover";
import type { ReactNode } from "react";
import { Check, LocateFixed } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CITIES } from "@rentsathi/shared";
import { useI18n } from "./i18n-provider";
import { Button, inputStyles } from "./ui";

export type Place = { city?: string; lat?: number; lng?: number };

/** City select plus an optional GPS button. If GPS is declined we ask for a city instead. */
export function LocationPicker({ value, onChange, dropdown = false }: { dropdown?: boolean; value: Place; onChange: (p: Place) => void }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<"idle" | "locating" | "denied">("idle");

  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const locate = () => {
    const id = ++request.current;
    if (!navigator.geolocation) return setState("denied");
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (id !== request.current) return;
        setState("idle");
        onChange({ lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) });
      },
      () => { if (id === request.current) setState("denied"); },
      { timeout: 10_000, maximumAge: 600_000 },
    );
  };

  const usingGps = value.lat !== undefined;
  if (dropdown) {
    const row = "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-start text-sm font-medium hover:bg-accent focus-visible:bg-accent";
    return <>
      <button type="button" className={`${row} shrink-0 text-primary`} onClick={locate} disabled={state === "locating"}>
        <LocateFixed size={17} aria-hidden />
        {state === "locating" ? t("search.locating") : t("search.useLocation")}
        {usingGps && <Check className="ms-auto" size={16} aria-hidden />}
      </button>
      {state === "denied" && <p role="status" className="px-3 pb-2 text-sm text-pending">{t("search.locationDenied")}</p>}
      <div className="mt-1 max-h-72 overflow-y-auto overscroll-contain border-t border-line pt-1">
        {[{ slug: "", nameEn: t("search.allCities"), nameUr: t("search.allCities") }, ...CITIES].map(city => {
          const selected = !usingGps && (value.city ?? "") === city.slug;
          return <button key={city.slug} type="button" aria-pressed={selected}
            className={`${row} aria-pressed:bg-accent aria-pressed:text-primary`}
            onClick={() => { request.current++; onChange(city.slug ? { city: city.slug } : {}); }}>
            {locale === "ur" ? city.nameUr : city.nameEn}
            {selected && <Check className="ms-auto" size={16} aria-hidden />}
          </button>;
        })}
      </div>
    </>;
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-sm">
          <span className="block font-semibold">{t("search.city")}</span>
          <select
            className={inputStyles}
            value={usingGps ? "__gps" : (value.city ?? "")}
            onChange={(e) => {
              if (e.target.value === "__gps") return locate();
              request.current++;
              setState("idle");
              onChange({ city: e.target.value || undefined });
            }}
          >
            <option value="">{t("search.chooseCity")}</option>
            {usingGps && <option value="__gps">{t("search.nearMe")}</option>}
            {CITIES.map((c) => (
              <option key={c.slug} value={c.slug}>{locale === "ur" ? c.nameUr : c.nameEn}</option>
            ))}
          </select>
        </label>
        <Button type="button" variant="ghost" className="min-h-12" onClick={locate} disabled={state === "locating"}>
          {state === "locating" ? t("search.locating") : t("search.useLocation")}
        </Button>
      </div>
      {state === "denied" && <p role="status" className="text-sm text-pending">{t("search.locationDenied")}</p>}
    </div>
  );
}

export function LocationDropdown({ value, onChange, children }: {
  value: Place; onChange: (place: Place) => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>{children}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={8} collisionPadding={12} aria-label={t("search.city")}
        className="rs-menu flex max-h-[var(--radix-popover-content-available-height)] w-64 max-w-[calc(100vw-24px)] flex-col">
        <LocationPicker dropdown value={value} onChange={next => {
          onChange(next);
          setOpen(false);
        }} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
