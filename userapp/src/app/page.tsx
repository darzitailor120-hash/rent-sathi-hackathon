import Storefront, { type Kit } from "@/components/storefront";
import type { Category, SearchPage } from "@/lib/catalog";

async function catalog<T>(path: string): Promise<T | undefined> {
  const base = process.env.RENTSATHI_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";
  try {
    const response = await fetch(base + path, {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(2000),
    });
    if (response.ok) return await response.json() as T;
  } catch {
    // Each section can recover independently through its client query.
  }
}

export default async function Home() {
  const [categories, listings, kits] = await Promise.all([
    catalog<{ items: Category[] }>("/categories"),
    catalog<SearchPage>("/listings?limit=24"),
    catalog<{ items: Kit[] }>("/packages?limit=6"),
  ]);
  return <Storefront categoriesSeed={categories} listingsSeed={listings} kitsSeed={kits} />;
}
