import { onTestFinished, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "../src/lib/db";
import { client, register, resetRateLimits } from "./helpers";
import { adminClient, approvedOwner, branchInput, category, jpeg, PDF, publishedListing, uid, upload } from "./fixtures";

beforeEach(() => resetRateLimits());

describe("supplier onboarding and approval", () => {
  it("draft → submit (needs a document) → reject with reason → resubmit → approve", async () => {
    const o = await register("supplier");
    const admin = await adminClient();
    const create = await o.c.post("/owner/organizations", {
      name: "Sana's Sound", ownerType: "INDIVIDUAL", contactEmail: o.email, contactPhone: "0301 2345678", branch: branchInput(),
    });
    expect(create.status).toBe(201);
    expect(create.body.approvalStatus).toBe("DRAFT");
    const id = create.body.id;

    // A second supplier profile for the same owner is refused.
    expect((await o.c.post("/owner/organizations", { name: "Again", ownerType: "INDIVIDUAL", contactEmail: o.email, contactPhone: "03012345678", branch: branchInput() })).status).toBe(409);

    const noDoc = await o.c.post(`/owner/organizations/${id}/submit`);
    expect(noDoc.status).toBe(422);
    expect(noDoc.body.fieldErrors.files).toBeTruthy();

    expect((await upload(o.c, `/owner/organizations/${id}/files?kind=identity`, Buffer.from("not a pdf"), "application/pdf")).status).toBe(422);
    expect((await upload(o.c, `/owner/organizations/${id}/files?kind=identity`, PDF, "application/pdf")).status).toBe(201);

    expect((await o.c.post(`/owner/organizations/${id}/submit`)).body.approvalStatus).toBe("SUBMITTED");
    const org = await prisma.organization.findUniqueOrThrow({ where: { id } });
    expect((await o.c.patch(`/owner/organizations/${id}`, { name: "Changed", version: org.version })).status).toBe(409);

    // Owners cannot decide their own verification.
    expect((await o.c.post(`/admin/verifications/${id}/decision`, { decision: "APPROVE" })).status).toBe(403);

    expect((await admin.c.post(`/admin/verifications/${id}/decision`, { decision: "REJECT" })).status).toBe(422);
    const rej = await admin.c.post(`/admin/verifications/${id}/decision`, { decision: "REJECT", reason: "CNIC copy is unreadable" });
    expect(rej.body).toMatchObject({ approvalStatus: "REJECTED", rejectionReason: "CNIC copy is unreadable" });

    const mine = await o.c.get("/owner/organizations");
    expect(mine.body.items[0].rejectionReason).toBe("CNIC copy is unreadable");

    expect((await o.c.post(`/owner/organizations/${id}/submit`)).status).toBe(200);
    expect((await admin.c.post(`/admin/verifications/${id}/decision`, { decision: "APPROVE" })).body.approvalStatus).toBe("APPROVED");
    expect(await prisma.auditEvent.count({ where: { targetId: id, action: { in: ["organization.reject", "organization.approve"] } } })).toBe(2);
  });

  it("serves verification documents only to admins, and logs each view", async () => {
    const o = await register("doc");
    const admin = await adminClient();
    const org = await o.c.post("/owner/organizations", { name: "Docs Co", ownerType: "BUSINESS", contactEmail: o.email, contactPhone: "03011111111", branch: branchInput() });
    const file = await upload(o.c, `/owner/organizations/${org.body.id}/files`, PDF, "application/pdf");
    expect((await o.c.get(`/admin/verification-files/${file.body.id}`)).status).toBe(403);
    const view = await admin.c.get(`/admin/verification-files/${file.body.id}`);
    expect(view.status).toBe(200);
    expect(view.headers["cache-control"]).toContain("no-store");
    expect(await prisma.auditEvent.count({ where: { action: "verification_file.view", targetId: file.body.id } })).toBe(1);
  });
});

describe("listings", () => {
  it("U03: incomplete listing gets field errors, stays saved as a draft and is not public", async () => {
    const owner = await approvedOwner();
    const draft = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Mic" });
    expect(draft.status).toBe(201);
    expect(draft.body.status).toBe("DRAFT");

    const sub = await owner.c.post(`/owner/listings/${draft.body.id}/submit`);
    expect(sub.status).toBe(422);
    expect(Object.keys(sub.body.fieldErrors)).toEqual(expect.arrayContaining(["titleEn", "description", "categoryId", "rates", "photos", "units"]));

    expect((await prisma.listing.findUniqueOrThrow({ where: { id: draft.body.id } })).status).toBe("DRAFT");
    expect((await client().get(`/listings/${draft.body.slug}`)).status).toBe(404);
  });

  it("publishes directly when review is off, including edits and new photos", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const url = "/admin/settings/listings";
    expect((await owner.c.patch(url, { approvalRequired: true })).status).toBe(403);
    expect((await admin.c.patch(url, { approvalRequired: "false" })).status).toBe(422);
    expect((await admin.c.patch(url, { approvalRequired: false })).body.approvalRequired).toBe(false);
    const l = await publishedListing(owner, admin);
    expect(l.submittedStatus).toBe("PUBLISHED");
    const live = await prisma.listing.findUniqueOrThrow({ where: { id: l.id } });
    expect(live.publishedAt).toBeTruthy();
    expect((await owner.c.patch(`/owner/listings/${l.id}`, { titleEn: "Updated projector", version: live.version })).body.status).toBe("PUBLISHED");
    const photo = await owner.c.agent.post(`/api/v1/owner/listings/${l.id}/media`).set("Origin", "http://localhost:3000").set("Content-Type", "image/jpeg").send(await jpeg());
    expect(photo.body.status).toBe("PUBLISHED");
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(200);
  });

  it("goes draft → in review → published, and a material edit sends it back to review", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const url = "/admin/settings/listings";
    onTestFinished(async () => { await admin.c.patch(url, { approvalRequired: false }); });
    expect((await admin.c.patch(url, { approvalRequired: true })).body.approvalRequired).toBe(true);
    const l = await publishedListing(owner, admin);
    expect(l.submittedStatus).toBe("IN_REVIEW");
    const pub = await client().get(`/listings/${l.slug}`);
    expect(pub.status).toBe(200);
    expect(pub.body).toMatchObject({ unitCount: 1, dailyRate: 300000, deposit: 500000, saved: false });
    // U01: the exact address is never public.
    expect(JSON.stringify(pub.body)).not.toContain("secret lane");

    // Price change: not material, stays live.
    const v1 = (await prisma.listing.findUniqueOrThrow({ where: { id: l.id } })).version;
    expect((await owner.c.patch(`/owner/listings/${l.id}`, { dailyRate: 280000, version: v1 })).body.status).toBe("PUBLISHED");
    // Title change: material, back to review and hidden.
    const v2 = (await prisma.listing.findUniqueOrThrow({ where: { id: l.id } })).version;
    expect((await owner.c.patch(`/owner/listings/${l.id}`, { titleEn: "Totally different projector", version: v2 })).body.status).toBe("IN_REVIEW");
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(404);
    await admin.c.patch(url, { approvalRequired: false });
    expect((await owner.c.post(`/owner/listings/${l.id}/submit`)).body.status).toBe("PUBLISHED");
  });

  it("an unapproved supplier cannot submit a listing for publication", async () => {
    const owner = await approvedOwner();
    await prisma.organization.update({ where: { id: owner.org.id }, data: { approvalStatus: "SUBMITTED" } });
    const draft = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Generator 5kVA" });
    const sub = await owner.c.post(`/owner/listings/${draft.body.id}/submit`);
    expect(sub.status).toBe(409);
  });

  it("U17: rejects tampered fields and negative money", async () => {
    const owner = await approvedOwner();
    const tamper = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Speaker", status: "PUBLISHED", organizationId: owner.org.id });
    expect(tamper.status).toBe(422);
    const neg = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Speaker", deposit: -100 });
    expect(neg.status).toBe(422);
    expect(neg.body.fieldErrors.deposit).toBeTruthy();
  });

  it("rejects a stale version with 409", async () => {
    const owner = await approvedOwner();
    const d = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Ladder 12ft" });
    expect((await owner.c.patch(`/owner/listings/${d.body.id}`, { titleEn: "Ladder 14ft", version: d.body.version })).status).toBe(200);
    expect((await owner.c.patch(`/owner/listings/${d.body.id}`, { titleEn: "Ladder 16ft", version: d.body.version })).status).toBe(409);
  });

  it("asset tags are unique within an organization", async () => {
    const owner = await approvedOwner();
    const d = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Drill set" });
    const tag = `DR-${uid()}`;
    expect((await owner.c.post(`/owner/listings/${d.body.id}/units`, { assetTag: tag })).status).toBe(201);
    const dup = await owner.c.post(`/owner/listings/${d.body.id}/units`, { assetTag: tag });
    expect(dup.status).toBe(409);
    expect(dup.body.fieldErrors.assetTag).toBeTruthy();
  });

  it("duplicates a listing as a new draft", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const copy = await owner.c.post(`/owner/listings/${l.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ status: "DRAFT", dailyRate: 300000 });
    expect(copy.body.slug).not.toBe(l.slug);
  });

  it("pause hides a listing; resume brings it back without another review", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    expect((await owner.c.post(`/owner/listings/${l.id}/pause`)).body.status).toBe("PAUSED");
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(404);
    expect((await owner.c.post(`/owner/listings/${l.id}/resume`)).body.status).toBe("PUBLISHED");
    expect((await client().get(`/listings/${l.slug}`)).status).toBe(200);
  });
});

describe("photos", () => {
  it("accepts tiny listing photos and enforces the exact 2 MB limit", async () => {
    const owner = await approvedOwner();
    const draft = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Small photo test" });
    const path = `/owner/listings/${draft.body.id}/media`;
    const tiny = await jpeg(1, 1);
    expect((await upload(owner.c, path, tiny, "image/jpeg")).status).toBe(201);
    expect((await upload(owner.c, path, Buffer.concat([await jpeg(32, 32)], 2_000_000), "image/jpeg")).status).toBe(201);
    expect((await upload(owner.c, path, Buffer.concat([tiny], 2_000_001), "image/jpeg")).status).toBe(422);
  });

  it("re-encodes uploads, strips metadata and rejects non-images", async () => {
    const owner = await approvedOwner();
    const d = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Camera kit" });
    const ok = await upload(owner.c, `/owner/listings/${d.body.id}/media`, await jpeg(2400, 1800), "image/jpeg");
    expect(ok.status).toBe(201);
    const media = ok.body.media[0];
    expect(media.width).toBe(1600); // resized

    const bytes = await owner.c.get(media.url).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(bytes.status).toBe(200);
    const meta = await sharp(bytes.body as Buffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();

    // Draft photos are not public.
    expect((await client().get(media.url)).status).toBe(404);

    const bad = await upload(owner.c, `/owner/listings/${d.body.id}/media`, Buffer.from("<script>alert(1)</script>"), "image/jpeg");
    expect(bad.status).toBe(422);
  });
});

describe("branch scope (U15)", () => {
  it("staff only manage listings in their own branch", async () => {
    const owner = await approvedOwner();
    const other = await prisma.branch.create({
      data: { organizationId: owner.org.id, name: "Second", city: "Bahawalpur", area: "Satellite Town", addressLine: "x", latitude: 29.4, longitude: 71.7 },
    });
    const staff = await register("staff");
    await prisma.membership.create({ data: { userId: staff.id, organizationId: owner.org.id, role: "BRANCH_STAFF", branchIds: [owner.branch.id] } });

    const mine = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Tent 20x20" });
    const theirs = await owner.c.post("/owner/listings", { branchId: other.id, titleEn: "Chairs x50" });

    expect((await staff.c.get(`/owner/listings/${mine.body.id}`)).status).toBe(200);
    expect((await staff.c.get(`/owner/listings/${theirs.body.id}`)).status).toBe(404);
    expect((await staff.c.patch(`/owner/listings/${theirs.body.id}`, { titleEn: "Hijacked", version: theirs.body.version })).status).toBe(404);
    expect((await staff.c.post("/owner/listings", { branchId: other.id, titleEn: "Sneaky" })).status).toBe(404);

    const list = await staff.c.get(`/owner/listings?organizationId=${owner.org.id}`);
    expect(list.body.items.map((l: { id: string }) => l.id)).toEqual([mine.body.id]);

    // A complete stranger sees nothing at all.
    const stranger = await register("stranger");
    expect((await stranger.c.get(`/owner/listings/${mine.body.id}`)).status).toBe(404);
  });
});

describe("public search", () => {
  it("filters by radius, text, category synonym and deposit; never returns drafts", async () => {
    // A unique spot in the desert so earlier test runs don't interfere.
    const lat = 28 + Math.random(), lng = 70 + Math.random();
    const owner = await approvedOwner({ latitude: lat, longitude: lng });
    const admin = await adminClient();
    const token = `zq${uid()}`;
    const cheap = await publishedListing(owner, admin, { titleEn: `Projector ${token} cheap`, deposit: 100000, dailyRate: 200000 });
    const pricey = await publishedListing(owner, admin, { titleEn: `Projector ${token} pricey`, deposit: 900000, dailyRate: 900000 });
    await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: `Projector ${token} draft` });

    const near = await client().get(`/listings?lat=${lat}&lng=${lng}&radiusKm=2&q=${token}&sort=price`);
    expect(near.status).toBe(200);
    expect(near.body.items.map((i: { id: string }) => i.id)).toEqual([cheap.id, pricey.id]);
    expect(near.body.items[0].distanceKm).toBe(0.5);

    const far = await client().get(`/listings?lat=${lat + 1}&lng=${lng}&radiusKm=5&q=${token}`);
    expect(far.body.items).toHaveLength(0);

    const deposit = await client().get(`/listings?lat=${lat}&lng=${lng}&radiusKm=2&maxDeposit=500000`);
    expect(deposit.body.items.map((i: { id: string }) => i.id)).toContain(cheap.id);
    expect(deposit.body.items.map((i: { id: string }) => i.id)).not.toContain(pricey.id);

    // Category synonym (as the assistant's Roman Urdu dictionary will use).
    const syn = await client().get(`/listings?lat=${lat}&lng=${lng}&radiusKm=2&q=${cheap.category.synonyms[0]}`);
    expect(syn.body.items.map((i: { id: string }) => i.id)).toEqual([cheap.id]);
  });

  it("U01: city selection without GPS, with stable cursor pages and no private address", async () => {
    const owner = await approvedOwner({ city: "Sukkur", latitude: 27.7, longitude: 68.86 });
    const admin = await adminClient();
    const ids = new Set<string>();
    for (let i = 0; i < 3; i++) ids.add((await publishedListing(owner, admin)).id);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: { body: { items: { id: string; city: string }[]; nextCursor: string | null } } =
        await client().get(`/listings?city=sukkur&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      for (const it of r.body.items) {
        expect(it.city).toBe("Sukkur");
        seen.push(it.id);
      }
      expect(JSON.stringify(r.body)).not.toContain("secret lane");
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length); // no duplicates across pages
    for (const id of ids) expect(seen).toContain(id);
  });

  it("rejects bad query params and bad cursors with 422", async () => {
    expect((await client().get("/listings?limit=500")).status).toBe(422);
    expect((await client().get("/listings?cursor=garbage")).status).toBe(422);
    expect((await client().get("/listings?city=atlantis")).status).toBe(422);
  });
});

describe("favorites", () => {
  it("saves across devices, flags a paused listing, refuses drafts", async () => {
    const owner = await approvedOwner();
    const admin = await adminClient();
    const l = await publishedListing(owner, admin);
    const renter = await register("renter");

    expect((await renter.c.agent.put(`/api/v1/me/favorites/${l.id}`).set("Origin", "http://localhost:3000")).status).toBe(204);
    expect((await renter.c.get(`/listings/${l.slug}`)).body.saved).toBe(true);

    await owner.c.post(`/owner/listings/${l.id}/pause`);
    const favs = await renter.c.get("/me/favorites");
    expect(favs.body.items[0]).toMatchObject({ listingId: l.id, available: false, photo: null });

    const draft = await owner.c.post("/owner/listings", { branchId: owner.branch.id, titleEn: "Hidden thing" });
    expect((await renter.c.agent.put(`/api/v1/me/favorites/${draft.body.id}`).set("Origin", "http://localhost:3000")).status).toBe(404);

    expect((await renter.c.del(`/me/favorites/${l.id}`)).status).toBe(204);
    expect((await renter.c.get("/me/favorites")).body.items).toHaveLength(0);
  });

  it("requires sign-in", async () => {
    const cat = await category();
    expect(cat.slug).toBeTruthy();
    expect((await client().get("/me/favorites")).status).toBe(401);
  });
});
