import { describe, expect, it } from "vitest";
import { mergeParsed, parseRequest, pkStart } from "./assistant";

describe("parseRequest", () => {
  it("reads the spec's Roman Urdu example", () => {
    const p = parseRequest("Bahawalpur mein kal 4 ghantay ke liye projector chahiye, budget 3000.");
    expect(p).toMatchObject({ city: "bahawalpur", dayOffset: 1, durationMinutes: 240, budget: 300_000, terms: ["projector"] });
    expect(p.hour).toBeUndefined(); // start time still unknown, so the assistant must ask
    expect(p.depositIncluded).toBeUndefined();
  });

  it("reads Urdu script with Urdu digits", () => {
    const p = parseRequest("لاہور میں پرسوں شام ۶ بجے جنریٹر چاہیے، ۵ ہزار تک");
    expect(p).toMatchObject({ city: "lahore", dayOffset: 2, hour: 18, budget: 500_000 });
    expect(p.terms).toContain("جنریٹر");
  });

  it("reads English with k amounts, days and delivery", () => {
    const p = parseRequest("Need 2 speakers in Karachi tomorrow 10am for 2 days, under 15k including deposit, with delivery");
    expect(p).toMatchObject({ city: "karachi", dayOffset: 1, hour: 10, durationMinutes: 2880, budget: 1_500_000, depositIncluded: true, delivery: true });
    expect(p.terms).toContain("speakers");
  });

  it("assumes evening for small hours without am/pm, and honours subah", () => {
    expect(parseRequest("kal 4 baje").hour).toBe(16);
    expect(parseRequest("kal subah 9 baje").hour).toBe(9);
    expect(parseRequest("aaj 11 baje").hour).toBe(11);
  });

  it("reads Roman Urdu number words and deposit exclusion", () => {
    expect(parseRequest("teen ghante ke liye mic, deposit alag").durationMinutes).toBe(180);
    expect(parseRequest("teen ghante ke liye mic, deposit alag").depositIncluded).toBe(false);
    expect(parseRequest("do din").durationMinutes).toBe(2880);
    expect(parseRequest("paanch hazar").budget).toBe(500_000);
  });

  it("does not read hours as money or money as hours", () => {
    const p = parseRequest("4k budget for 4 hours");
    expect(p.budget).toBe(400_000);
    expect(p.durationMinutes).toBe(240);
  });
});

describe("mergeParsed", () => {
  it("lets later answers fill gaps and override", () => {
    const m = mergeParsed([parseRequest("kal projector chahiye budget 3000"), parseRequest("shaam 6 baje"), parseRequest("4 ghante")]);
    expect(m).toMatchObject({ dayOffset: 1, hour: 18, durationMinutes: 240, budget: 300_000, terms: ["projector"] });
  });
});

describe("pkStart", () => {
  it("resolves 'tomorrow 6 pm' in Pakistan time across the UTC date line", () => {
    // 21:00 UTC on 17 Dec is 02:00 on 18 Dec in Pakistan, so "tomorrow" is 19 Dec.
    const now = new Date("2026-12-17T21:00:00Z");
    expect(pkStart(now, 1, 18).toISOString()).toBe("2026-12-19T13:00:00.000Z");
  });
});
