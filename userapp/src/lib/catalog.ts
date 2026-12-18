"use client";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ListingCard } from "@rentsathi/shared";
import { api, catalogSignal } from "./api";

export type Category = { id: string; slug: string; nameEn: string; nameUr: string };
export type SearchPage = { items: ListingCard[]; nextCursor: string | null; applied: { city: string | null; radiusKm: number | null; sort: string } };

export function useCategories(initialData?: { items: Category[] }) {
  return useQuery({ queryKey: ["categories"], initialData, retry: false, queryFn: ({ signal }) => api<{ items: Category[] }>("/categories", { signal: catalogSignal(signal) }), staleTime: 3600_000 });
}

/** Search params are the URL's params, so filters survive refresh and sharing. */
export function useSearch(params: URLSearchParams, enabled = true, initialPage?: SearchPage) {
  const base = new URLSearchParams(params);
  base.delete("cursor");
  const key = base.toString();
  return useInfiniteQuery({
    queryKey: ["search", key],
    enabled,
    retry: false,
    initialData: initialPage ? { pages: [initialPage], pageParams: [null] } : undefined,
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams(base);
      if (pageParam) p.set("cursor", pageParam);
      return api<SearchPage>(`/listings?${p.toString()}`, { signal: catalogSignal(signal) });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** Only the parameters the API accepts are forwarded. */
export const SEARCH_KEYS = ["city", "lat", "lng", "radiusKm", "category", "q", "start", "end", "maxDailyRate", "maxHourlyRate", "maxDeposit", "delivery", "sort", "limit"] as const;
export function apiParams(src: URLSearchParams) {
  const out = new URLSearchParams();
  for (const k of SEARCH_KEYS) {
    const v = src.get(k);
    if (v) out.set(k, v);
  }
  return out;
}
