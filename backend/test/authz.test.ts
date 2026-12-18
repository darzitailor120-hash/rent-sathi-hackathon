import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/db";
import { assertOrgAccess } from "../src/lib/authz";
import { AppError } from "../src/lib/errors";
import { register } from "./helpers";

async function orgWithTwoBranches() {
  const org = await prisma.organization.create({
    data: { name: "Test Rentals", ownerType: "BUSINESS", contactEmail: "org@example.test", contactPhone: "+923001112233", approvalStatus: "APPROVED" },
  });
  const mk = (name: string, lat: number, lng: number) =>
    prisma.branch.create({ data: { organizationId: org.id, name, city: "Lahore", area: name, addressLine: "private", latitude: lat, longitude: lng } });
  return { org, a: await mk("Gulberg", 31.52, 74.35), b: await mk("DHA", 31.47, 74.41) };
}

describe("organization and branch scope", () => {
  it("owners reach every branch; staff only their assigned branch", async () => {
    const { org, a, b } = await orgWithTwoBranches();
    const owner = await register("owner");
    const staff = await register("staff");
    await prisma.membership.create({ data: { userId: owner.id, organizationId: org.id, role: "OWNER" } });
    await prisma.membership.create({ data: { userId: staff.id, organizationId: org.id, role: "BRANCH_STAFF", branchIds: [a.id] } });

    await expect(assertOrgAccess(owner.id, org.id, { branchId: b.id })).resolves.toBeTruthy();
    await expect(assertOrgAccess(staff.id, org.id, { branchId: a.id })).resolves.toBeTruthy();

    // U15: staff from another branch gets nothing, and the denial is recorded.
    const denied = assertOrgAccess(staff.id, org.id, { branchId: b.id });
    await expect(denied).rejects.toBeInstanceOf(AppError);
    await expect(denied).rejects.toMatchObject({ code: "NOT_FOUND" });
    const log = await prisma.auditEvent.findFirst({ where: { actorId: staff.id, action: "access.denied", targetId: b.id } });
    expect(log).not.toBeNull();
  });

  it("staff cannot use owner-only actions; outsiders cannot see the org at all", async () => {
    const { org, a } = await orgWithTwoBranches();
    const staff = await register("staff2");
    const outsider = await register("outsider");
    await prisma.membership.create({ data: { userId: staff.id, organizationId: org.id, role: "BRANCH_STAFF", branchIds: [a.id] } });

    await expect(assertOrgAccess(staff.id, org.id, { roles: ["OWNER"] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(assertOrgAccess(outsider.id, org.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("database rejects out-of-range coordinates", async () => {
    const { org } = await orgWithTwoBranches();
    await expect(
      prisma.branch.create({ data: { organizationId: org.id, name: "Bad", city: "X", area: "X", addressLine: "x", latitude: 123, longitude: 0 } }),
    ).rejects.toThrow();
  });

  it("finds branches within a radius using the earthdistance index", async () => {
    const { org } = await orgWithTwoBranches();
    // ~10 km around Gulberg: both Lahore branches are inside, Karachi is not.
    await prisma.branch.create({ data: { organizationId: org.id, name: "Clifton", city: "Karachi", area: "Clifton", addressLine: "x", latitude: 24.81, longitude: 67.03 } });
    const rows = await prisma.$queryRaw<{ name: string; m: number }[]>`
      SELECT name, earth_distance(ll_to_earth(latitude, longitude), ll_to_earth(31.52, 74.35)) AS m
      FROM branches
      WHERE organization_id = ${org.id}::uuid
        AND earth_box(ll_to_earth(31.52, 74.35), 10000) @> ll_to_earth(latitude, longitude)
        AND earth_distance(ll_to_earth(latitude, longitude), ll_to_earth(31.52, 74.35)) <= 10000
      ORDER BY m, name`;
    expect(rows.map((r) => r.name)).toEqual(["Gulberg", "DHA"]);
  });
});
