import { describe, expect, it } from "vitest";
import { normalizePkPhone } from "./phone";
import { applyBps } from "./money";

describe("normalizePkPhone", () => {
  it.each(["03001234567", "+923001234567", "0092 300 1234567", "92-300-1234567"])("%s", (v) =>
    expect(normalizePkPhone(v)).toBe("+923001234567"),
  );
  it("rejects landline/garbage", () => expect(normalizePkPhone("0421234567")).toBeNull());
});

describe("applyBps", () => {
  it("rounds half up", () => {
    expect(applyBps(150, 1000)).toBe(15);
    expect(applyBps(5, 1000)).toBe(1); // 0.5 -> 1
  });
});
