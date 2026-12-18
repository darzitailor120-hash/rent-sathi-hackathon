"use client";
import { useState } from "react";
import { CITIES } from "@rentsathi/shared";
import { useI18n } from "./i18n-provider";
import { Button, inputStyles } from "./ui";

export type Place = { city?: string; lat?: number; lng?: number };

/** City select plus an optional GPS button. If GPS is declined we ask for a city instead. */
export function LocationPicker({ value, onChange }: { value: Place; onChange: (p: Place) => void }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<"idle" | "locating" | "denied">("idle");

  const locate = () => {
    if (!navigator.geolocation) return setState("denied");
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setState("idle");
        onChange({ lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) });
      },
      () => setState("denied"),
      { timeout: 10_000, maximumAge: 600_000 },
    );
  };

  const usingGps = value.lat !== undefined;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1 text-sm">
          <span className="block font-semibold">{t("search.city")}</span>
          <select
            className={inputStyles}
            value={usingGps ? "__gps" : (value.city ?? "")}
            onChange={(e) => (e.target.value === "__gps" ? locate() : onChange({ city: e.target.value || undefined }))}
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
