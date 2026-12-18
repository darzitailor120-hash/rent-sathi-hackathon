import { describe, expect, it } from "vitest";
import { isOpenAt, openingHoursSchema } from "./schemas/operations";

// 2031-05-05 is a Monday. 05:00Z = 10:00 Pakistan time.
const at = (iso: string) => new Date(iso);

describe("isOpenAt", () => {
  it("is always open when no hours are set", () => {
    expect(isOpenAt({}, [], at("2031-05-05T22:00:00Z"))).toBe(true);
  });

  it("uses Pakistan time and treats unset days as closed", () => {
    const hours = openingHoursSchema.parse({ mon: { open: "09:00", close: "21:00" } });
    expect(isOpenAt(hours, [], at("2031-05-05T05:00:00Z"))).toBe(true); // Mon 10:00
    expect(isOpenAt(hours, [], at("2031-05-05T16:00:00Z"))).toBe(true); // Mon 21:00 (closing time itself is fine)
    expect(isOpenAt(hours, [], at("2031-05-05T16:30:00Z"))).toBe(false); // Mon 21:30
    expect(isOpenAt(hours, [], at("2031-05-06T05:00:00Z"))).toBe(false); // Tuesday not set
  });

  it("closure days win over hours", () => {
    expect(isOpenAt({}, ["2031-05-05"], at("2031-05-05T05:00:00Z"))).toBe(false);
  });

  it("rejects closing before opening", () => {
    expect(openingHoursSchema.safeParse({ mon: { open: "21:00", close: "09:00" } }).success).toBe(false);
  });
});
