"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export type Favorite = {
  listingId: string; slug: string; titleEn: string; titleUr: string | null; city: string; area: string; ownerName: string;
  hourlyRate: number | null; dailyRate: number | null; deposit: number; photo: string | null; available: boolean;
};

export const favoritesKey = ["favorites"] as const;

export function useFavorites(enabled: boolean) {
  return useQuery({
    queryKey: favoritesKey,
    queryFn: ({ signal }) => api<{ items: Favorite[] }>("/me/favorites", { signal }),
    enabled,
  });
}
