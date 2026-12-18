// Repeatable demo seed (safe to run many times). Local environments only.
import { PrismaClient, type MembershipRole, type PlatformRole } from "@prisma/client";
import { hashPassword } from "../src/lib/password";
import { seedCatalog } from "./seed-catalog";
import { seedPlanning } from "./seed-planning";
import { seedOperations } from "./seed-operations";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed demo credentials in production.");
  process.exit(1);
}

const prisma = new PrismaClient();
const DEMO_PASSWORD = "rentsathi-demo-123";

const people: { email: string; name: string; phone?: string; roles?: PlatformRole[]; locale?: "en" | "ur" }[] = [
  { email: "renter@demo.rentsathi.pk", name: "Ayesha Khan", phone: "+923001110001" },
  { email: "renter2@demo.rentsathi.pk", name: "Bilal Ahmed", phone: "+923001110002", locale: "ur" },
  { email: "owner.lahore@demo.rentsathi.pk", name: "Usman Tariq", phone: "+923001110003" },
  { email: "owner.bwp@demo.rentsathi.pk", name: "Sana Malik", phone: "+923001110004" },
  { email: "staff.gulberg@demo.rentsathi.pk", name: "Hamza Raza", phone: "+923001110005" },
  { email: "support@demo.rentsathi.pk", name: "Support Agent", roles: ["SUPPORT"] },
  { email: "finance@demo.rentsathi.pk", name: "Finance Officer", roles: ["FINANCE"] },
  { email: "admin@demo.rentsathi.pk", name: "Platform Admin", roles: ["ADMIN"] },
];

// Pakistan time. Sunday is short; a branch can add closed days (Eid, repairs) from Settings.
const day = (open: string, close: string) => ({ open, close });
const hours = {
  mon: day("09:00", "20:00"), tue: day("09:00", "20:00"), wed: day("09:00", "20:00"), thu: day("09:00", "20:00"),
  fri: day("09:00", "20:00"), sat: day("10:00", "18:00"), sun: day("12:00", "18:00"),
};

const orgs = [
  {
    id: "00000000-0000-4000-8000-000000000101",
    name: "Lahore Event Rentals",
    ownerType: "BUSINESS" as const,
    owner: "owner.lahore@demo.rentsathi.pk",
    contactPhone: "+923001110003",
    branches: [
      { id: "00000000-0000-4000-8000-000000000201", name: "Gulberg", city: "Lahore", area: "Gulberg III", addressLine: "Demo plaza, Main Boulevard", latitude: 31.5204, longitude: 74.3587 },
      { id: "00000000-0000-4000-8000-000000000202", name: "Clifton", city: "Karachi", area: "Clifton Block 5", addressLine: "Demo tower, Khayaban-e-Roomi", latitude: 24.8138, longitude: 67.0300 },
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000102",
    name: "Sana's Projector & Sound",
    ownerType: "INDIVIDUAL" as const,
    owner: "owner.bwp@demo.rentsathi.pk",
    contactPhone: "+923001110004",
    branches: [
      { id: "00000000-0000-4000-8000-000000000203", name: "Model Town", city: "Bahawalpur", area: "Model Town A", addressLine: "Demo street 4", latitude: 29.3956, longitude: 71.6836 },
    ],
  },
];

async function main() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const ids: Record<string, string> = {};
  for (const p of people) {
    const u = await prisma.user.upsert({
      where: { email: p.email },
      update: { name: p.name, platformRoles: p.roles ?? [] },
      create: {
        email: p.email, name: p.name, phone: p.phone ?? null, passwordHash, locale: p.locale ?? "en",
        platformRoles: p.roles ?? [],
      },
    });
    ids[p.email] = u.id;
  }

  for (const o of orgs) {
    await prisma.organization.upsert({
      where: { id: o.id },
      update: {},
      create: { id: o.id, name: o.name, ownerType: o.ownerType, contactEmail: o.owner, contactPhone: o.contactPhone, approvalStatus: "APPROVED" },
    });
    for (const b of o.branches) {
      // Hours are rewritten each run: earlier seeds stored them in an older shape.
      await prisma.branch.upsert({ where: { id: b.id }, update: { openingHours: hours }, create: { ...b, organizationId: o.id, openingHours: hours } });
    }
    await upsertMembership(ids[o.owner]!, o.id, "OWNER", []);
  }
  // Staff scoped to the Gulberg branch only.
  await upsertMembership(ids["staff.gulberg@demo.rentsathi.pk"]!, orgs[0]!.id, "BRANCH_STAFF", [orgs[0]!.branches[0]!.id]);

  const catalog = await seedCatalog(prisma);
  const planning = await seedPlanning(prisma);
  const ops = await seedOperations(prisma, "renter@demo.rentsathi.pk", "owner.bwp@demo.rentsathi.pk", orgs[1]!.id);

  console.log(`Seeded ${people.length} users, ${orgs.length} suppliers, ${orgs.flatMap((o) => o.branches).length} branches.`);
  console.log(`Seeded ${catalog.categories} categories and ${catalog.listings} published listings (illustrative demo media).`);
  console.log(`Seeded ${planning.packages} packages and ${planning.blocks} new calendar blocks.`);
  if (ops.scenarios.length) console.log(`Seeded demo rentals: ${ops.scenarios.join(", ")}.`);
  console.log(`Demo password for every account: ${DEMO_PASSWORD}`);
}

async function upsertMembership(userId: string, organizationId: string, role: MembershipRole, branchIds: string[]) {
  await prisma.membership.upsert({
    where: { userId_organizationId: { userId, organizationId } },
    update: { role, branchIds },
    create: { userId, organizationId, role, branchIds },
  });
}

main().finally(() => prisma.$disconnect());
