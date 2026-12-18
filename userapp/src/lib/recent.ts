"use client";

import { useEffect, useState } from "react";

const key = "rs_recent_listings";
const limit = 4;

function readRecent(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(saved)) return saved.filter((slug): slug is string => typeof slug === "string" && /^[a-z0-9-]+$/i.test(slug)).slice(0, limit);
  } catch { /* Browsing history is optional. */ }
  return [];
}

export function useRecentListings() {
  const [slugs, setSlugs] = useState<string[]>([]);
  useEffect(() => setSlugs(readRecent()), []);
  return slugs;
}

export function useRecordListing(slug?: string) {
  useEffect(() => {
    if (!slug) return;
    try {
      const recent = [slug, ...readRecent().filter((item) => item !== slug)].slice(0, limit);
      localStorage.setItem(key, JSON.stringify(recent));
    } catch { /* Browsing still works when storage is restricted. */ }
  }, [slug]);
}
