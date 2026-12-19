import sharp from "sharp";
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/db";
import { client, PASSWORD, register } from "./helpers";

export const uid = () => randomBytes(4).toString("hex");

/** A real JPEG with EXIF metadata, to prove the server strips it. */
export const jpeg = (w = 640, h = 480) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 15, g: 94, b: 92 } } })
    .jpeg()
    .withExif({ IFD0: { Copyright: "secret-gps-owner" } })
    .toBuffer();

export const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

export async function adminClient() {
  const a = await register("admin");
  await prisma.user.update({ where: { id: a.id }, data: { platformRoles: ["ADMIN"] } });
  // Re-login so the session reflects the new role.
  await a.c.post("/auth/login", { email: a.email, password: PASSWORD });
  return a;
}

export async function category() {
  const slug = `cat-${uid()}`;
  return prisma.category.create({ data: { slug, nameEn: `Category ${slug}`, nameUr: "زمرہ", synonyms: [`syn${slug}`] } });
}

export const branchInput = (over: Partial<{ latitude: number; longitude: number; city: string }> = {}) => ({
  name: "Main branch", city: over.city ?? "Bahawalpur", area: "Model Town A", addressLine: "House 12, Street 4, secret lane",
  latitude: over.latitude ?? 29.3956, longitude: over.longitude ?? 71.6836, serviceRadiusKm: 15,
});

/** Owner with an APPROVED organization and one branch (approval done directly in DB). */
export async function approvedOwner(over: Parameters<typeof branchInput>[0] = {}) {
  const o = await register("owner");
  const res = await o.c.post("/owner/organizations", {
    name: `Rentals ${uid()}`, ownerType: "BUSINESS", contactEmail: o.email, contactPhone: "03001234567", branch: branchInput(over),
  });
  if (res.status !== 201) throw new Error(`onboarding failed ${res.status} ${JSON.stringify(res.body)}`);
  const org = await prisma.organization.update({ where: { id: res.body.id }, data: { approvalStatus: "APPROVED" }, include: { branches: true } });
  return { ...o, org, branch: org.branches[0]! };
}

/** Creates a complete listing and pushes it through submit + admin approval. */
export async function publishedListing(
  owner: Awaited<ReturnType<typeof approvedOwner>>,
  admin: Awaited<ReturnType<typeof adminClient>>,
  over: Record<string, unknown> = {},
) {
  const cat = await category();
  const create = await owner.c.post("/owner/listings", {
    branchId: owner.branch.id, categoryId: cat.id, titleEn: `Projector ${uid()}`,
    description: "Bright 3500 lumen projector with HDMI, remote and carry bag.", hourlyRate: 50000, dailyRate: 300000,
    deposit: 500000, ...over,
  });
  if (create.status !== 201) throw new Error(`create failed ${JSON.stringify(create.body)}`);
  const id = create.body.id as string;
  await owner.c.agent.post(`/api/v1/owner/listings/${id}/media`).set("Origin", "http://localhost:3000").set("Content-Type", "image/jpeg").send(await jpeg());
  await owner.c.post(`/owner/listings/${id}/units`, { assetTag: `T-${uid()}` });
  const sub = await owner.c.post(`/owner/listings/${id}/submit`);
  if (sub.status !== 200) throw new Error(`submit failed ${JSON.stringify(sub.body)}`);
  if (sub.body.status === "IN_REVIEW") {
    const ok = await admin.c.post(`/admin/listings/${id}/decision`, { decision: "APPROVE" });
    if (ok.status !== 200) throw new Error(`approve failed ${JSON.stringify(ok.body)}`);
  } else if (sub.body.status !== "PUBLISHED") throw new Error("Expected published listing");
  return { id, slug: create.body.slug as string, category: cat, submittedStatus: sub.body.status };
}

export const upload = (c: ReturnType<typeof client>, path: string, body: Buffer, type: string) =>
  c.agent.post(`/api/v1${path}`).set("Origin", "http://localhost:3000").set("Content-Type", type).send(body);

/** The prep checklist staff tick before marking an order ready. */
export const PREP = { unitsChecked: true, accessoriesPacked: true, cleaned: true } as const;
