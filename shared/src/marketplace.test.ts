import { describe, expect, it } from "vitest";
import { publicationIssues, searchQuerySchema, adminDecisionSchema, onboardingSchema } from "./schemas/marketplace";

const ok = {
  titleEn: "Epson 3500 lumen projector",
  description: "Bright HD projector with HDMI and VGA inputs, ideal for seminars.",
  categoryId: "c",
  hourlyRate: 50000,
  dailyRate: null,
  deposit: 500000,
  selfPickup: true,
  delivery: false,
  photoCount: 1,
  readyUnitCount: 1,
};

describe("publicationIssues", () => {
  it("passes a complete listing", () => expect(publicationIssues(ok)).toEqual([]));
  it("flags every missing requirement", () => {
    const fields = publicationIssues({ ...ok, titleEn: "Pro", description: "short", categoryId: null, hourlyRate: null, photoCount: 0, readyUnitCount: 0, selfPickup: false })
      .map((i) => i.field);
    expect(fields).toEqual(["titleEn", "description", "categoryId", "rates", "fulfillment", "photos", "units"]);
  });
  it("rejects more than 10 photos", () => expect(publicationIssues({ ...ok, photoCount: 11 })[0]?.field).toBe("photos"));
});

describe("searchQuerySchema", () => {
  it("coerces query strings and applies defaults", () => {
    const q = searchQuerySchema.parse({ city: "bahawalpur", maxDailyRate: "300000", delivery: "true" });
    expect(q).toMatchObject({ city: "bahawalpur", maxDailyRate: 300000, delivery: true, radiusKm: 25, sort: "relevance", limit: 20 });
  });
  it("caps page size at 50 and rejects unknown params", () => {
    expect(searchQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ ownerId: "x" }).success).toBe(false);
  });
  it("needs lat and lng together", () => expect(searchQuerySchema.safeParse({ lat: "31.5" }).success).toBe(false));
});

describe("admin decisions", () => {
  it("requires a reason to reject", () => {
    expect(adminDecisionSchema.safeParse({ decision: "REJECT" }).success).toBe(false);
    expect(adminDecisionSchema.safeParse({ decision: "REJECT", reason: "Blurry CNIC copy" }).success).toBe(true);
    expect(adminDecisionSchema.safeParse({ decision: "APPROVE" }).success).toBe(true);
  });
});

describe("onboarding", () => {
  it("normalizes phone and only accepts known cities", () => {
    const base = { name: "Sana Rentals", ownerType: "INDIVIDUAL", contactEmail: "S@X.PK", contactPhone: "0301-2345678",
      branch: { name: "Main", city: "Bahawalpur", area: "Model Town", addressLine: "Street 4, house 12", latitude: 29.39, longitude: 71.68, serviceRadiusKm: 15 } };
    const v = onboardingSchema.parse(base);
    expect(v.contactPhone).toBe("+923012345678");
    expect(v.contactEmail).toBe("s@x.pk");
    expect(onboardingSchema.safeParse({ ...base, branch: { ...base.branch, city: "Atlantis" } }).success).toBe(false);
  });
});
