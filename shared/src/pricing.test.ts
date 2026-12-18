import { describe, expect, it } from "vitest";
import { quoteItem, quotePackage } from "./pricing";

const projector = { hourlyRate: 50_000, dailyRate: 300_000, minDurationMinutes: 60 }; // Rs 500/h, Rs 3,000/day

describe("quoteItem", () => {
  it("spec example: 7 hours at Rs 500/h or Rs 3,000/day costs Rs 3,000 (daily wins)", () => {
    const q = quoteItem(projector, 7 * 60)!;
    expect(q).toMatchObject({ method: "daily", rent: 300_000, days: 1 });
  });
  it("short rentals use hourly, rounding up to the next hour", () => {
    expect(quoteItem(projector, 90)).toMatchObject({ method: "hourly", hours: 2, rent: 100_000 });
  });
  it("applies the minimum period first", () => {
    expect(quoteItem({ ...projector, minDurationMinutes: 240 }, 60)).toMatchObject({ method: "hourly", hours: 4, rent: 200_000 });
  });
  it("uses days plus hourly remainder when cheaper than an extra day", () => {
    // 26 h: 2 days = 6,000; 1 day + 2 h = 4,000; 26 h hourly = 13,000
    expect(quoteItem(projector, 26 * 60)).toMatchObject({ method: "daily+hourly", days: 1, hours: 2, rent: 400_000 });
  });
  it("skips unsupported options", () => {
    expect(quoteItem({ hourlyRate: null, dailyRate: 100_000, minDurationMinutes: 60 }, 25 * 60)).toMatchObject({ method: "daily", days: 2 });
    expect(quoteItem({ hourlyRate: 10_000, dailyRate: null, minDurationMinutes: 60 }, 25 * 60)).toMatchObject({ method: "hourly", hours: 25 });
    expect(quoteItem({ hourlyRate: null, dailyRate: null, minDurationMinutes: 60 }, 60)).toBeNull();
  });
  it("multiplies by quantity and rejects bad input", () => {
    expect(quoteItem(projector, 60, 3)!.rent).toBe(150_000);
    expect(() => quoteItem(projector, 60, 0)).toThrow();
    expect(() => quoteItem(projector, 0)).toThrow();
  });
});

describe("quotePackage", () => {
  const lines = [
    { listingId: "projector", quantity: 1, deposit: 500_000, optional: false, ...projector },
    { listingId: "speaker", quantity: 2, deposit: 300_000, optional: false, hourlyRate: 20_000, dailyRate: 100_000, minDurationMinutes: 60 },
    { listingId: "mic", quantity: 1, deposit: 50_000, optional: true, hourlyRate: 5_000, dailyRate: null, minDurationMinutes: 60 },
  ];
  it("discounts eligible rent only; deposits are per unit and never discounted", () => {
    const q = quotePackage(lines, 1000, 4 * 60); // 10% off, 4 hours
    // projector 4h = 2,000; speakers 2 × 800 = 1,600 → rent 3,600, discount 360
    expect(q.rent).toBe(360_000);
    expect(q.discount).toBe(36_000);
    expect(q.rentAfterDiscount).toBe(324_000);
    expect(q.deposit).toBe(500_000 + 2 * 300_000);
    expect(q.lines.map((l) => l.listingId)).toEqual(["projector", "speaker"]);
  });
  it("includes optional extras only when chosen", () => {
    expect(quotePackage(lines, 0, 60, ["mic"]).lines.map((l) => l.listingId)).toContain("mic");
  });
  it("rounds the discount half up and validates basis points", () => {
    const one = [{ listingId: "x", quantity: 1, deposit: 0, optional: false, hourlyRate: 15, dailyRate: null, minDurationMinutes: 60 }];
    expect(quotePackage(one, 1000, 60).discount).toBe(2); // 1.5 paisa → 2
    expect(() => quotePackage(one, 10_001, 60)).toThrow();
  });
});
