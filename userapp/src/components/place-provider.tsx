"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { cityBySlug } from "@rentsathi/shared";
import type { Place } from "./location-picker";

const storageKey = "rs_last_place";
const PlaceContext = createContext<{ place: Place; choosePlace: (place: Place) => void } | null>(null);

export function PlaceProvider({ children }: { children: ReactNode }) {
  const [place, setPlace] = useState<Place>({});
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Place | null;
      if (saved?.city && cityBySlug(saved.city)) setPlace({ city: saved.city });
    } catch { /* The location preference is optional. */ }
  }, []);

  const choosePlace = useCallback((next: Place) => {
    setPlace(next);
    try {
      if (next.city) localStorage.setItem(storageKey, JSON.stringify({ city: next.city }));
      else localStorage.removeItem(storageKey);
    } catch { /* The active location still works without storage. */ }
  }, []);

  return <PlaceContext.Provider value={{ place, choosePlace }}>{children}</PlaceContext.Provider>;
}

export function usePlace() {
  const context = useContext(PlaceContext);
  if (!context) throw new Error("usePlace outside PlaceProvider");
  return context;
}

export function placeParams(place: Place) {
  const params = new URLSearchParams();
  if (place.lat !== undefined && place.lng !== undefined) {
    params.set("lat", String(place.lat));
    params.set("lng", String(place.lng));
  } else if (place.city) params.set("city", place.city);
  return params;
}
