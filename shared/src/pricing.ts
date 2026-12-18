// Pricing rules (spec §6). All amounts are integer paisa. Never trust totals from a client:
// the server recomputes with these same functions.
import { applyBps } from "./money";

export interface Rates {
  hourlyRate: number | null;
  dailyRate: number | null;
  minDurationMinutes: number;
}

export type PricingMethod = "daily" | "daily+hourly" | "hourly";

export interface ItemQuote {
  method: PricingMethod;
  billableMinutes: number;
  days: number;
  hours: number;
  perUnit: number;
  quantity: number;
  rent: number;
}

const DAY = 24 * 60;

/**
 * Rent for one item over `minutes`. The minimum period applies first, then every supported option is
 * priced and the cheapest wins:
 *  - daily: whole days, rounded up
 *  - daily+hourly: whole days plus the remainder in hours, rounded up
 *  - hourly: hours, rounded up
 * Returns null when the listing offers no usable rate.
 */
export function quoteItem(r: Rates, minutes: number, quantity = 1): ItemQuote | null {
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a positive integer");
  if (!(minutes > 0)) throw new Error("Duration must be positive");
  const billable = Math.max(minutes, r.minDurationMinutes);
  const options: Omit<ItemQuote, "quantity" | "rent">[] = [];

  if (r.dailyRate) {
    const days = Math.ceil(billable / DAY);
    options.push({ method: "daily", billableMinutes: billable, days, hours: 0, perUnit: days * r.dailyRate });
  }
  if (r.dailyRate && r.hourlyRate && billable >= DAY) {
    const days = Math.floor(billable / DAY);
    const hours = Math.ceil((billable - days * DAY) / 60);
    options.push({ method: "daily+hourly", billableMinutes: billable, days, hours, perUnit: days * r.dailyRate + hours * r.hourlyRate });
  }
  if (r.hourlyRate) {
    const hours = Math.ceil(billable / 60);
    options.push({ method: "hourly", billableMinutes: billable, days: 0, hours, perUnit: hours * r.hourlyRate });
  }
  if (!options.length) return null;
  // Cheapest wins; on a tie, the earlier (simpler) option in the list above is kept.
  const best = options.reduce((a, b) => (b.perUnit < a.perUnit ? b : a));
  return { ...best, quantity, rent: best.perUnit * quantity };
}

export interface PackageLineInput extends Rates {
  listingId: string;
  quantity: number;
  deposit: number;
  optional: boolean;
}

export interface PackageQuote {
  lines: (ItemQuote & { listingId: string; optional: boolean; deposit: number })[];
  rent: number;
  discount: number;
  rentAfterDiscount: number;
  deposit: number;
  missingRate: string[];
}

/**
 * Package price: quantity × item rent for required lines (plus chosen optional ones), then the package
 * discount on that eligible rent only (rounded half up). Deposits are per unit and never discounted.
 */
export function quotePackage(lines: PackageLineInput[], discountBps: number, minutes: number, chosenOptional: string[] = []): PackageQuote {
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > 10_000) throw new Error("Discount must be 0–10000 basis points");
  const out: PackageQuote["lines"] = [];
  const missingRate: string[] = [];
  for (const l of lines) {
    if (l.optional && !chosenOptional.includes(l.listingId)) continue;
    const q = quoteItem(l, minutes, l.quantity);
    if (!q) {
      missingRate.push(l.listingId);
      continue;
    }
    out.push({ ...q, listingId: l.listingId, optional: l.optional, deposit: l.deposit * l.quantity });
  }
  const rent = out.reduce((s, l) => s + l.rent, 0);
  const discount = applyBps(rent, discountBps);
  return { lines: out, rent, discount, rentAfterDiscount: rent - discount, deposit: out.reduce((s, l) => s + l.deposit, 0), missingRate };
}
