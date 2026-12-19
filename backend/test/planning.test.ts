import { beforeEach, describe, expect, it } from "vitest";
import { pkStart } from "@rentsathi/shared";
import { prisma } from "../src/lib/db";
import { isOverlapError } from "../src/lib/availability";
import { client, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, publishedListing, uid } from "./fixtures";

beforeEach(() => resetRateLimits());

const at = (iso: string) => new Date(iso).toISOString();
const unitsOf = (listingId: string) => prisma.unit.findMany({ where: { listingId }, orderBy: { assetTag: "asc" } });

async function addUnit(owner: Awaited<ReturnType<typeof approvedOwner>>, listingId: string) {
  const r = await owner.c.post(`/owner/listings/${listingId}/units`, { assetTag: `T-${uid()}` });
  expect(r.status).toBe(201);
}

describe("calendar blocks", () => {
  it("previews conflicts, rejects overlaps with 409, allows back-to-back blocks and frees released time", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const [unit] = await unitsOf(l.id);

    const first = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-03-01T07:00:00Z"), until: at("2031-03-01T12:00:00Z"), kind: "MAINTENANCE", reason: "Service" });
    expect(first.status).toBe(201);

    const preview = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-03-01T10:00:00Z"), until: at("2031-03-01T14:00:00Z"), kind: "BLOCKED", dryRun: true });
    expect(preview.status).toBe(200);
    expect(preview.body.ok).toBe(false);
    expect(preview.body.conflicts).toHaveLength(1);

    const clash = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-03-01T10:00:00Z"), until: at("2031-03-01T14:00:00Z"), kind: "BLOCKED" });
    expect(clash.status).toBe(409);

    // U06 (zero buffer): one ends at noon, the next starts at noon.
    const adjacent = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-03-01T12:00:00Z"), until: at("2031-03-01T15:00:00Z"), kind: "BLOCKED" });
    expect(adjacent.status).toBe(201);

    const cal = await owner.c.get(`/owner/calendar?organizationId=${owner.org.id}&from=${encodeURIComponent(at("2031-03-01T00:00:00Z"))}&to=${encodeURIComponent(at("2031-03-02T00:00:00Z"))}`);
    expect(cal.status).toBe(200);
    expect(cal.body.allocations.filter((a: { unitId: string }) => a.unitId === unit!.id)).toHaveLength(2);

    expect((await owner.c.del(`/owner/blocks/${first.body.items[0].id}`)).status).toBe(204);
    expect((await prisma.allocation.findUnique({ where: { id: first.body.items[0].id } }))!.state).toBe("RELEASED");
    const again = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-03-01T10:00:00Z"), until: at("2031-03-01T11:00:00Z"), kind: "BLOCKED" });
    expect(again.status).toBe(201);
  });

  it("the database itself refuses overlapping allocations", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const [unit] = await unitsOf(l.id);
    const base = { organizationId: owner.org.id, unitId: unit!.id, state: "RESERVED" as const };
    await prisma.allocation.create({ data: { ...base, occupiedFrom: new Date("2031-04-01T00:00:00Z"), occupiedUntil: new Date("2031-04-02T00:00:00Z") } });
    const err = await prisma.allocation.create({ data: { ...base, occupiedFrom: new Date("2031-04-01T12:00:00Z"), occupiedUntil: new Date("2031-04-03T00:00:00Z") } }).catch((e) => e);
    expect(isOverlapError(err)).toBe(true);
    // Released history never blocks.
    await prisma.allocation.create({ data: { ...base, state: "RELEASED", occupiedFrom: new Date("2031-04-01T06:00:00Z"), occupiedUntil: new Date("2031-04-01T08:00:00Z") } });
  });

  it("hides units of other suppliers and rejects bad windows", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const [unit] = await unitsOf(l.id);
    const stranger = await register("stranger");
    const r = await stranger.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-05-01T00:00:00Z"), until: at("2031-05-02T00:00:00Z"), kind: "BLOCKED" });
    expect(r.status).toBe(404);
    const bad = await owner.c.post("/owner/blocks", { unitIds: [unit!.id], from: at("2031-05-02T00:00:00Z"), until: at("2031-05-01T00:00:00Z"), kind: "BLOCKED" });
    expect(bad.status).toBe(422);
  });
});

describe("packages", () => {
  async function kit() {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const speaker = await publishedListing(owner, admin, { titleEn: `Speaker ${uid()}`, hourlyRate: 80000, dailyRate: 450000, deposit: 1500000 });
    await addUnit(owner, speaker.id); // two speakers in stock
    const projector = await publishedListing(owner, admin);
    return { owner, admin, speaker, projector };
  }

  it("validates rows, publishes, prices with the discount on rent only, and lists publicly", async () => {
    const { owner, speaker, projector } = await kit();
    const dup = await owner.c.post("/owner/packages", { branchId: owner.branch.id, titleEn: "Duplicate rows kit", items: [{ listingId: speaker.id, quantity: 1 }, { listingId: speaker.id, quantity: 1 }] });
    expect(dup.status).toBe(422);

    const other = await approvedOwner();
    const foreign = await publishedListing(other, await adminClient());
    const cross = await owner.c.post("/owner/packages", { branchId: owner.branch.id, titleEn: "Cross supplier kit", items: [{ listingId: foreign.id, quantity: 1 }] });
    expect(cross.status).toBe(422);

    const created = await owner.c.post("/owner/packages", {
      branchId: owner.branch.id, titleEn: "Hall sound kit", discountBps: 1000,
      items: [{ listingId: speaker.id, quantity: 2 }],
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe("DRAFT");
    // One required item is not a package.
    expect((await owner.c.post(`/owner/packages/${created.body.id}/publish`)).status).toBe(422);

    const upd = await owner.c.patch(`/owner/packages/${created.body.id}`, { version: created.body.version, items: [{ listingId: speaker.id, quantity: 2 }, { listingId: projector.id, quantity: 1 }] });
    expect(upd.status).toBe(200);
    const pub = await owner.c.post(`/owner/packages/${created.body.id}/publish`);
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe("PUBLISHED");

    const guest = client();
    const view = await guest.get(`/packages/${created.body.slug}`);
    expect(view.status).toBe(200);
    expect(view.body.components).toHaveLength(2);
    expect(JSON.stringify(view.body)).not.toContain("secret lane");

    // 4 hours: speakers 2 × 3,200 + projector 2,000 = 8,400 rent; 10% off = 840. Deposits 2 × 15,000 + 5,000.
    const a = await guest.get(`/packages/${created.body.slug}/availability?start=${encodeURIComponent(at("2031-06-01T10:00:00Z"))}&end=${encodeURIComponent(at("2031-06-01T14:00:00Z"))}`);
    expect(a.status).toBe(200);
    expect(a.body.ok).toBe(true);
    expect(a.body.quote).toMatchObject({ rent: 840_000, discount: 84_000, rentAfterDiscount: 756_000, deposit: 3_500_000 });
  });

  it("U05: a kit needing two speakers fails as a whole when one is blocked, and names the next common slot", async () => {
    const { owner, speaker, projector } = await kit();
    const created = await owner.c.post("/owner/packages", {
      branchId: owner.branch.id, titleEn: "Two speaker kit",
      items: [{ listingId: speaker.id, quantity: 2 }, { listingId: projector.id, quantity: 1 }],
    });
    await owner.c.post(`/owner/packages/${created.body.id}/publish`);
    const [s1] = await unitsOf(speaker.id);
    const block = await owner.c.post("/owner/blocks", { unitIds: [s1!.id], from: at("2031-07-01T08:00:00Z"), until: at("2031-07-01T16:00:00Z"), kind: "MAINTENANCE" });
    expect(block.status).toBe(201);

    const a = await client().get(`/packages/${created.body.slug}/availability?start=${encodeURIComponent(at("2031-07-01T10:00:00Z"))}&end=${encodeURIComponent(at("2031-07-01T14:00:00Z"))}`);
    expect(a.body.ok).toBe(false);
    const short = a.body.components.find((c: { listingId: string }) => c.listingId === speaker.id);
    expect(short).toMatchObject({ needed: 2, free: 1, ok: false });
    expect(a.body.components.find((c: { listingId: string }) => c.listingId === projector.id).ok).toBe(true);
    expect(a.body.nextSlot).toBe(at("2031-07-01T16:00:00Z"));
    // Checking availability never reserves anything.
    expect(await prisma.allocation.count({ where: { unit: { listingId: { in: [speaker.id, projector.id] } }, state: { in: ["HELD", "RESERVED"] } } })).toBe(0);
  });

  it("hides a package when a required item stops being public", async () => {
    const { owner, speaker, projector } = await kit();
    const created = await owner.c.post("/owner/packages", { branchId: owner.branch.id, titleEn: "Paused item kit", items: [{ listingId: speaker.id, quantity: 1 }, { listingId: projector.id, quantity: 1 }] });
    await owner.c.post(`/owner/packages/${created.body.id}/publish`);
    expect((await client().get(`/packages/${created.body.slug}`)).status).toBe(200);
    expect((await owner.c.post(`/owner/listings/${projector.id}/pause`)).status).toBe(200);
    expect((await client().get(`/packages/${created.body.slug}`)).status).toBe(404);
  });
});

describe("compare and listing availability", () => {
  it("compares totals and flags archived listings without exposing them", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const a = await publishedListing(owner, admin);
    const b = await publishedListing(owner, admin);
    expect((await owner.c.post(`/owner/listings/${b.id}/archive`)).status).toBe(200);
    const r = await client().get(`/compare?ids=${a.id},${b.id}&hours=7`);
    expect(r.status).toBe(200);
    const [ia, ib] = r.body.items;
    // Spec example: 7 hours at 500/h or 3,000/day costs 3,000; plus 5,000 deposit.
    expect(ia).toMatchObject({ available: true, rent: 300_000, method: "daily", total: 800_000 });
    expect(ib).toMatchObject({ available: false, photo: null, total: null });
    expect((await client().get(`/compare?ids=${[a.id, a.id, a.id, a.id].join(",")}`)).status).toBe(422);
  });

  it("counts free units for a window", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const [u] = await unitsOf(l.id);
    await owner.c.post("/owner/blocks", { unitIds: [u!.id], from: at("2031-08-01T00:00:00Z"), until: at("2031-08-02T00:00:00Z"), kind: "BLOCKED" });
    const busy = await client().get(`/listings/${l.slug}/availability?start=${encodeURIComponent(at("2031-08-01T10:00:00Z"))}&end=${encodeURIComponent(at("2031-08-01T12:00:00Z"))}`);
    expect(busy.body.freeUnits).toBe(0);
    const free = await client().get(`/listings/${l.slug}/availability?start=${encodeURIComponent(at("2031-08-03T10:00:00Z"))}&end=${encodeURIComponent(at("2031-08-03T12:00:00Z"))}`);
    expect(free.body.freeUnits).toBe(1);
    expect(free.body.quote).toMatchObject({ method: "hourly", rent: 100_000, deposit: 500_000 });

    const search = (start: string, end?: string) => client().get(`/listings?${new URLSearchParams({ category: l.category.slug, start, ...(end ? { end } : {}) })}`);
    const blocked = await search("2031-08-01T10:00:00Z", "2031-08-01T12:00:00Z");
    expect(blocked.status).toBe(200);
    expect(blocked.body.items).not.toContainEqual(expect.objectContaining({ id: l.id }));
    const available = await search("2031-08-03T10:00:00Z", "2031-08-03T12:00:00Z");
    expect(available.status).toBe(200);
    expect(available.body.items).toContainEqual(expect.objectContaining({ id: l.id }));
    expect((await search("2031-08-03T10:00:00Z")).status).toBe(422);
  });
});

describe("assistant", () => {
  it("U02: Roman Urdu request, immediate results without time or deposit answers, only items within the agreed budget", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const word = `lumo${uid()}`;
    const cheap = await publishedListing(owner, admin, { titleEn: `${word} projector basic` }); // 4 h = 2,000
    await publishedListing(owner, admin, { titleEn: `${word} projector premium`, hourlyRate: 100_000, dailyRate: 600_000 }); // 4 h = 4,000
    const c = client();
    const first = `Bahawalpur mein kal 4 ghantay ke liye ${word} chahiye, budget 3000`;

    const r1 = await c.post("/recommendations", { messages: [first] });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ ask: null, matcher: "keyword" });
    expect(r1.body.results[0]).toMatchObject({ id: cheap.id, facts: { freeUnits: null } });
    expect(r1.body.filters).toMatchObject({ city: "bahawalpur", durationMinutes: 240, budget: 300_000 });

    const r2 = await c.post("/recommendations", { messages: [first, "shaam 6 baje"] });
    expect(r2.body.ask).toBeNull();

    const r3 = await c.post("/recommendations", { messages: [first, "shaam 6 baje"], answers: { depositIncluded: false } });
    expect(r3.body.ask).toBeNull();
    expect(r3.body.filters.start).toBe(pkStart(new Date(), 1, 18).toISOString());
    expect(r3.body.results.map((x: { id: string }) => x.id)).toEqual([cheap.id]);
    expect(r3.body.results[0].facts).toMatchObject({ rent: 200_000, total: 200_000, depositInBudget: false, freeUnits: 1, method: "hourly" });

    // Budget includes the 5,000 deposit: nothing fits, and the reason is explained.
    const r4 = await c.post("/recommendations", { messages: [first, "shaam 6 baje"], answers: { depositIncluded: true } });
    expect(r4.body.results).toEqual([]);
    expect(r4.body.unmet).toEqual(["budget"]);

    expect((await c.post(`/recommendations/${r3.body.eventId}/feedback`, { clickedId: cheap.id, helpful: true })).status).toBe(204);
    expect((await c.post(`/recommendations/${r3.body.eventId}/feedback`, { clickedId: owner.org.id })).status).toBe(422);
    const ev = await prisma.recommendationEvent.findUniqueOrThrow({ where: { id: r3.body.eventId } });
    expect(ev).toMatchObject({ clickedId: cheap.id, helpful: true });
    expect(JSON.stringify(ev.filters)).not.toContain("Bahawalpur mein"); // no message text stored
  });

  it("asks what is needed first, defaults to a day without prompting and excludes booked-out items", async () => {
    const c = client();
    expect((await c.post("/recommendations", { messages: ["kal chahiye"] })).body.ask).toBe("item");

    const owner = await approvedOwner();
    const admin = await adminClient();
    const word = `vexo${uid()}`;
    const l = await publishedListing(owner, admin, { titleEn: `${word} generator` });
    const skipped = await c.post("/recommendations", { messages: [`${word} chahiye`] });
    expect(skipped.body.ask).toBeNull();
    expect(skipped.body.filters.assumedDuration).toBe(true);
    expect(skipped.body.results[0]).toMatchObject({ id: l.id, facts: { freeUnits: null } });

    const [u] = await unitsOf(l.id);
    const start = pkStart(new Date(), 2, 10);
    await owner.c.post("/owner/blocks", { unitIds: [u!.id], from: new Date(start.getTime() - 3_600_000).toISOString(), until: new Date(start.getTime() + 10 * 3_600_000).toISOString(), kind: "BLOCKED" });
    const booked = await c.post("/recommendations", { messages: [`parson subah 10 baje 3 ghante ${word}`] });
    expect(booked.body.results).toEqual([]);
    expect(booked.body.unmet).toEqual(["availability"]);
  });

  it("ranks the thing asked for above cheaper accessories of it", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    // A made-up noun keeps other tests' listings out of the results.
    // Each digit gets its own letter: one shared letter made nouns alike enough to fuzzy-match older runs' listings.
    const noun = `zent${uid().replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!)}`;
    const stand = await publishedListing(owner, admin, { titleEn: `Tripod ${noun} stand`, hourlyRate: 15_000, dailyRate: 80_000 });
    const item = await publishedListing(owner, admin, { titleEn: `Epson HD ${noun}` });
    const r = await client().post("/recommendations", { messages: [noun], answers: { skip: ["day", "time", "duration"] } });
    expect(r.body.results.map((x: { id: string }) => x.id)).toEqual([item.id, stand.id]);
    const one = await client().post("/recommendations", {
      messages: [`${noun} tomorrow at 10 am for 4 hours`, "I just need one, one out of these"],
      previousIds: [stand.id, item.id],
    });
    expect(one.body.results.map((x: { id: string }) => x.id)).toEqual([item.id]);
    expect(one.body.packages).toEqual([]);
    const accessoryOnly = await client().post("/recommendations", {
      messages: [noun, "pick one of these"], previousIds: [stand.id],
    });
    expect(accessoryOnly.body).toMatchObject({ results: [], packages: [], unmet: ["match"] });
    expect(one.body.filters.durationMinutes).toBe(240);
    expect(one.body.filters.start).toBe(pkStart(new Date(), 1, 10).toISOString());
    expect((await prisma.recommendationEvent.findUniqueOrThrow({ where: { id: one.body.eventId } })).resultIds).toEqual([item.id]);
  });

  it("limits each requested city separately and excludes other cities", async () => {
    const admin = await adminClient();
    const noun = `optic${uid()}`;
    for (const [city, count] of [["Karachi", 3], ["Bahawalpur", 1], ["Lahore", 1]] as const) {
      const owner = await approvedOwner();
      await prisma.branch.update({ where: { id: owner.branch.id }, data: { city } });
      for (let i = 0; i < count; i++) await publishedListing(owner, admin, { titleEn: `${noun} model ${i}` });
    }
    const r = await client().post("/recommendations", {
      messages: [`Two ${noun} from Karachi and two ${noun} from Bahawalpur`], city: "lahore",
    });
    expect(r.body.results.map((x: { facts: { city: string } }) => x.facts.city)).toEqual(["Karachi", "Karachi", "Bahawalpur"]);
    expect(r.body.packages).toEqual([]);
  });

  it("U16: works with no hosted AI or maps, and labels the matcher honestly", async () => {
    const r = await client().post("/recommendations", { messages: ["Karachi mein projector chahiye"], answers: { skip: ["day", "time", "duration"] } });
    expect(r.status).toBe(200);
    expect(r.body.matcher).toBe("keyword");
    expect(r.body.filters.city).toBe("karachi");
  });
});
