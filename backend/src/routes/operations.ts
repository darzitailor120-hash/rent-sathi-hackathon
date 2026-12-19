// Branch settings and closures, staff, payout details, metrics and statements, payouts, reconciliation,
// failed background jobs, and van delivery tasks (phase 4b).
import express, { Router } from "express";
import { z } from "zod";
import {
  branchSettingsSchema, closureSchema, noShowSchema, openingHoursSchema, payoutAccountSchema, payoutCreateSchema,
  rescheduleSchema, scopeQuerySchema, staffAddSchema, staffScopeSchema, taskActionSchema,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, requirePlatformRole, scopedBranchIds } from "../lib/authz";
import { audit } from "../lib/audit";
import { hit } from "../lib/rate-limit";
import { idempotent } from "../lib/idempotency";
import { encryptJson } from "../lib/secure";
import { verifyPassword } from "../lib/password";
import { listSlots } from "../lib/booking";
import { opsStatus } from "../lib/monitoring";
import { commissionOwed, commissionTiers, dueLimit } from "../lib/commission";
import {
  createPayout, eligibleForPayout, sendPayout, slotFits, metrics, pkDay, reconcile, recordNoShow, reschedule, statement, statementCsv, taskAction,
} from "../lib/operations";
import { loadOwnerBooking, loadRenterBooking } from "./bookings";

export const operations = Router();
const rid = (req: express.Request) => String(req.id);
const uuid = z.string().uuid();
const HOUR = 3_600_000;

operations.use(["/owner/branches", "/owner/organizations", "/owner/staff", "/owner/metrics", "/owner/statements", "/owner/tasks", "/owner/orders"], requireAuth);
operations.use(["/finance/payouts", "/finance/reconciliation"], requireAuth, requirePlatformRole("FINANCE", "ADMIN"));
operations.use("/admin/jobs", requireAuth, requirePlatformRole("ADMIN"));
operations.use("/admin/ops", requireAuth, requirePlatformRole("ADMIN", "FINANCE", "SUPPORT"));

/** The same status uptime monitors see, for platform staff in the dashboard. */
operations.get("/admin/ops", async (_req, res) => {
  res.json(await opsStatus());
});

/** Branch with access check. Settings and closures are for owners; staff may read their own branches. */
async function loadBranch(userId: string, id: string, requestId: string, ownerOnly = false) {
  const b = await prisma.branch.findUnique({ where: { id: uuid.parse(id) } });
  if (!b) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(userId, b.organizationId, { branchId: b.id, roles: ownerOnly ? ["OWNER"] : undefined, requestId });
  return b;
}

// ======================= Branch settings and closures =======================

const branchView = (b: { id: string; name: string; openingHours: unknown; serviceRadiusM: number; version: number }, closures: { id: string; date: string; reason: string | null }[]) => {
  const hours = openingHoursSchema.safeParse(b.openingHours);
  return { id: b.id, name: b.name, openingHours: hours.success ? hours.data : {}, serviceRadiusKm: Math.round(b.serviceRadiusM / 1000), version: b.version, closures };
};

operations.get("/owner/branches/:id/settings", async (req, res) => {
  const b = await loadBranch(req.user!.id, String(req.params.id), rid(req));
  const closures = await prisma.branchClosure.findMany({ where: { branchId: b.id, date: { gte: pkDay(new Date()) } }, orderBy: { date: "asc" }, select: { id: true, date: true, reason: true } });
  res.json(branchView(b, closures));
});

operations.put("/owner/branches/:id/settings", async (req, res) => {
  const b = await loadBranch(req.user!.id, String(req.params.id), rid(req), true);
  const input = branchSettingsSchema.parse(req.body);
  const n = await prisma.branch.updateMany({
    where: { id: b.id, version: input.version },
    data: { openingHours: input.openingHours, serviceRadiusM: input.serviceRadiusKm * 1000, version: { increment: 1 } },
  });
  if (!n.count) throw new AppError("CONFLICT", "Someone else changed these settings. Reload and try again.");
  await audit({ actorId: req.user!.id, action: "branch.settings", targetType: "branch", targetId: b.id, change: { openingHours: input.openingHours, serviceRadiusKm: input.serviceRadiusKm }, correlationId: rid(req) });
  const fresh = await prisma.branch.findUniqueOrThrow({ where: { id: b.id } });
  const closures = await prisma.branchClosure.findMany({ where: { branchId: b.id, date: { gte: pkDay(new Date()) } }, orderBy: { date: "asc" }, select: { id: true, date: true, reason: true } });
  // Existing bookings keep their times; staff can see which ones now fall outside hours on the calendar.
  res.json(branchView(fresh, closures));
});

operations.post("/owner/branches/:id/closures", async (req, res) => {
  const b = await loadBranch(req.user!.id, String(req.params.id), rid(req), true);
  const input = closureSchema.parse(req.body);
  if (input.date < pkDay(new Date())) throw new AppError("VALIDATION_FAILED", "Choose today or a later date", { date: ["Past dates can't be closed"] });
  const dayStart = new Date(Date.parse(`${input.date}T00:00:00Z`) - 5 * HOUR);
  const affected = await prisma.booking.findMany({
    where: {
      branchId: b.id, status: { in: ["CONFIRMED", "READY", "ACTIVE"] },
      OR: [{ startAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 24 * HOUR) } }, { endAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 24 * HOUR) } }],
    },
    select: { id: true, reference: true },
  });
  try {
    const c = await prisma.branchClosure.create({ data: { branchId: b.id, date: input.date, reason: input.reason ?? null } });
    await audit({ actorId: req.user!.id, action: "branch.closure.add", targetType: "branch", targetId: b.id, change: { date: input.date }, correlationId: rid(req) });
    // Closing doesn't cancel anything: affected bookings are listed so staff can contact the renters.
    res.status(201).json({ id: c.id, date: c.date, reason: c.reason, affectedBookings: affected });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new AppError("CONFLICT", "That day is already closed");
    throw e;
  }
});

operations.delete("/owner/branches/:id/closures/:closureId", async (req, res) => {
  const b = await loadBranch(req.user!.id, String(req.params.id), rid(req), true);
  const n = await prisma.branchClosure.deleteMany({ where: { id: uuid.parse(req.params.closureId), branchId: b.id } });
  if (!n.count) throw new AppError("NOT_FOUND", "Not found");
  await audit({ actorId: req.user!.id, action: "branch.closure.remove", targetType: "branch", targetId: b.id, correlationId: rid(req) });
  res.status(204).end();
});

// ======================= Staff =======================

const orgParam = (req: express.Request) => uuid.parse(req.params.orgId);

operations.get("/owner/organizations/:orgId/staff", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  const rows = await prisma.membership.findMany({ where: { organizationId: orgId }, include: { user: { select: { name: true, email: true } } }, orderBy: { createdAt: "asc" } });
  res.json({ items: rows.map((m) => ({ id: m.id, userId: m.userId, name: m.user.name, email: m.user.email, role: m.role, branchIds: m.branchIds })) });
});

const assertOwnBranches = async (orgId: string, ids: string[]) => {
  const n = await prisma.branch.count({ where: { organizationId: orgId, id: { in: ids } } });
  if (n !== new Set(ids).size) throw new AppError("VALIDATION_FAILED", "Choose branches of this organization", { branchIds: ["Unknown branch"] });
};

/** Adds an existing RentSathi account as branch staff. No invite email: the person signs in as usual. */
operations.post("/owner/organizations/:orgId/staff", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  await hit(`staff-add:${req.user!.id}`, 20, 3600);
  const input = staffAddSchema.parse(req.body);
  await assertOwnBranches(orgId, input.branchIds);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // Same message for "no account" and "already a member" would hide nothing useful from an owner; be specific.
  if (!user) throw new AppError("VALIDATION_FAILED", "No RentSathi account uses this email", { email: ["Ask them to sign up first, then add them"] });
  if (await prisma.membership.findUnique({ where: { userId_organizationId: { userId: user.id, organizationId: orgId } } })) {
    throw new AppError("CONFLICT", "This person is already part of the organization");
  }
  const m = await prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role: "BRANCH_STAFF", branchIds: [...new Set(input.branchIds)] } });
  await audit({ actorId: req.user!.id, action: "staff.add", targetType: "organization", targetId: orgId, change: { userId: user.id, branchIds: m.branchIds }, correlationId: rid(req) });
  res.status(201).json({ id: m.id, userId: user.id, name: user.name, email: user.email, role: m.role, branchIds: m.branchIds });
});

const loadStaff = async (req: express.Request) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  const m = await prisma.membership.findFirst({ where: { id: uuid.parse(req.params.memberId), organizationId: orgId } });
  if (!m) throw new AppError("NOT_FOUND", "Not found");
  if (m.role === "OWNER") throw new AppError("CONFLICT", "The owner's access can't be changed here");
  return m;
};

operations.patch("/owner/organizations/:orgId/staff/:memberId", async (req, res) => {
  const m = await loadStaff(req);
  const input = staffScopeSchema.parse(req.body);
  await assertOwnBranches(m.organizationId, input.branchIds);
  const updated = await prisma.membership.update({ where: { id: m.id }, data: { branchIds: [...new Set(input.branchIds)] } });
  await audit({ actorId: req.user!.id, action: "staff.scope", targetType: "organization", targetId: m.organizationId, change: { userId: m.userId, from: m.branchIds, to: updated.branchIds }, correlationId: rid(req) });
  res.json({ id: updated.id, branchIds: updated.branchIds });
});

/** Takes effect on the person's next request: access is checked against memberships every time. */
operations.delete("/owner/organizations/:orgId/staff/:memberId", async (req, res) => {
  const m = await loadStaff(req);
  await prisma.$transaction([
    prisma.fulfillmentTask.updateMany({ where: { organizationId: m.organizationId, assigneeId: m.userId, status: { in: ["SCHEDULED"] } }, data: { assigneeId: null } }),
    prisma.membership.delete({ where: { id: m.id } }),
  ]);
  await audit({ actorId: req.user!.id, action: "staff.remove", targetType: "organization", targetId: m.organizationId, change: { userId: m.userId }, correlationId: rid(req) });
  res.status(204).end();
});

// ======================= Payout account =======================

operations.get("/owner/organizations/:orgId/payout-account", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  const a = await prisma.payoutAccount.findUnique({ where: { organizationId: orgId } });
  res.json(a ? { accountTitle: a.accountTitle, bankName: a.bankName, last4: a.last4, updatedAt: a.updatedAt } : null);
});

/** Where money goes: owners only, password required again, IBAN stored encrypted and never shown in full. */
operations.put("/owner/organizations/:orgId/payout-account", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  await hit(`payout-account:${req.user!.id}`, 5, 3600);
  const input = payoutAccountSchema.parse(req.body);
  const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(me.passwordHash, input.password))) {
    await audit({ actorId: req.user!.id, action: "payout_account.reauth_failed", targetType: "organization", targetId: orgId, correlationId: rid(req) });
    throw new AppError("VALIDATION_FAILED", "Password is incorrect", { password: ["Password is incorrect"] });
  }
  const data = { accountTitle: input.accountTitle, bankName: input.bankName, ibanEnc: encryptJson(input.iban), last4: input.iban.slice(-4), updatedById: req.user!.id };
  const a = await prisma.payoutAccount.upsert({ where: { organizationId: orgId }, update: data, create: { organizationId: orgId, ...data } });
  await audit({ actorId: req.user!.id, action: "payout_account.set", targetType: "organization", targetId: orgId, change: { bankName: a.bankName, last4: a.last4 }, correlationId: rid(req) });
  // Tell every owner, so a hijacked session can't quietly redirect payouts.
  const owners = await prisma.membership.findMany({ where: { organizationId: orgId, role: "OWNER" }, include: { user: { select: { email: true } } } });
  await prisma.outbox.createMany({
    data: owners.map((o) => ({ topic: "email", payload: { to: o.user.email, subject: "Your payout account was changed", text: `Payouts now go to ${a.bankName} account ending ${a.last4}. If this wasn't you, contact RentSathi support now.` } })),
  });
  res.json({ accountTitle: a.accountTitle, bankName: a.bankName, last4: a.last4, updatedAt: a.updatedAt });
});

// ======================= Metrics and statements =======================

/** Resolves the requested scope to the branches the caller may see. */
async function scope(req: express.Request) {
  const q = scopeQuerySchema.parse(req.query);
  const allowed = await scopedBranchIds(req.user!.id, q.organizationId, rid(req));
  if (q.branchId && !allowed.includes(q.branchId)) {
    await assertOrgAccess(req.user!.id, q.organizationId, { branchId: q.branchId, requestId: rid(req) });
  }
  const branchIds = q.branchId ? [q.branchId] : allowed;
  const all = await prisma.branch.count({ where: { organizationId: q.organizationId } });
  return { ...q, branchIds, whole: branchIds.length === all };
}

operations.get("/owner/metrics", async (req, res) => {
  const s = await scope(req);
  res.json(await metrics(s.organizationId, s.branchIds, s.from, s.to));
});

operations.get("/owner/statements", async (req, res) => {
  const s = await scope(req);
  const result = await statement(s.organizationId, s.whole ? null : s.branchIds, s.from, s.to);
  res.json({ from: s.from, to: s.to, ...result });
});

operations.get("/owner/statements.csv", async (req, res) => {
  const s = await scope(req);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: s.organizationId }, select: { name: true } });
  const result = await statement(s.organizationId, s.whole ? null : s.branchIds, s.from, s.to);
  await audit({ actorId: req.user!.id, action: "statement.export", targetType: "organization", targetId: s.organizationId, change: { from: s.from.toISOString(), to: s.to.toISOString() }, correlationId: rid(req) });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="rentsathi-statement-${pkDay(s.from)}-to-${pkDay(new Date(s.to.getTime() - 1))}.csv"`);
  res.send(statementCsv(result, { organization: org.name, from: s.from, to: s.to }));
});

/** The owner's RentSathi commission: what they owe now and the rates by item price. */
operations.get("/owner/organizations/:orgId/commission", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  const [owed, tiers, limit, org] = await Promise.all([
    commissionOwed(orgId), commissionTiers(), dueLimit(),
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { suspendedForDues: true } }),
  ]);
  res.json({ owed, tiers, dueLimit: limit, suspendedForDues: org.suspendedForDues });
});

operations.get("/owner/organizations/:orgId/payouts", async (req, res) => {
  const orgId = orgParam(req);
  await assertOrgAccess(req.user!.id, orgId, { roles: ["OWNER"], requestId: rid(req) });
  const [items, pending] = await Promise.all([
    prisma.payout.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 50, include: { _count: { select: { items: true } } } }),
    eligibleForPayout(orgId),
  ]);
  res.json({
    pending: pending.total,
    items: items.map((p) => ({ id: p.id, amount: p.amount, status: p.status, accountLast4: p.accountLast4, bookings: p._count.items, createdAt: p.createdAt })),
  });
});

// ======================= Finance: payouts and reconciliation =======================

operations.get("/finance/payouts/eligible", async (_req, res) => {
  const orgs = await prisma.organization.findMany({ where: { approvalStatus: "APPROVED" }, select: { id: true, name: true } });
  const accounts = new Map((await prisma.payoutAccount.findMany({ select: { organizationId: true, bankName: true, last4: true } })).map((a) => [a.organizationId, { bankName: a.bankName, last4: a.last4 }]));
  const rows = await Promise.all(orgs.map(async (o) => ({ organizationId: o.id, name: o.name, account: accounts.get(o.id) ?? null, ...(await eligibleForPayout(o.id)) })));
  res.json({ items: rows.filter((r) => r.total > 0) });
});

operations.get("/finance/payouts", async (_req, res) => {
  const items = await prisma.payout.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { _count: { select: { items: true } } } });
  const orgs = new Map((await prisma.organization.findMany({ where: { id: { in: items.map((p) => p.organizationId) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  res.json({ items: items.map((p) => ({ id: p.id, organization: orgs.get(p.organizationId), amount: p.amount, status: p.status, accountLast4: p.accountLast4, bookings: p._count.items, createdAt: p.createdAt })) });
});

operations.post("/finance/payouts", async (req, res) => {
  const input = payoutCreateSchema.parse(req.body);
  await idempotent(req, res, "payout.create", async () => {
    const p = await createPayout(input.organizationId, req.user!.id);
    return { status: 201, body: { id: p.id, amount: p.amount, status: p.status, accountLast4: p.accountLast4 } };
  });
});

/** Retries a payout whose provider call failed. Same provider key, so it can never pay twice. */
operations.post("/finance/payouts/:id/retry", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const p = await prisma.payout.findUnique({ where: { id } });
  if (!p) throw new AppError("NOT_FOUND", "Not found");
  if (await prisma.membership.findUnique({ where: { userId_organizationId: { userId: req.user!.id, organizationId: p.organizationId } } })) {
    throw new AppError("FORBIDDEN", "You can't release a payout to an organization you belong to");
  }
  await idempotent(req, res, `payout.retry:${id}`, async () => {
    const done = await sendPayout(id);
    await audit({ actorId: req.user!.id, action: "payout.retry", targetType: "organization", targetId: p.organizationId, change: { payoutId: id, status: done.status } });
    return { status: 200, body: { id, status: done.status } };
  });
});

operations.get("/finance/reconciliation", async (_req, res) => {
  const runs = await prisma.reconciliationRun.findMany({ orderBy: { day: "desc" }, take: 30 });
  res.json({ items: runs });
});

operations.post("/finance/reconciliation/run", async (req, res) => {
  await hit(`recon:${req.user!.id}`, 10, 3600);
  const run = await reconcile();
  await audit({ actorId: req.user!.id, action: "reconciliation.run", targetType: "reconciliation", targetId: run.id, correlationId: rid(req) });
  res.json(run);
});

// ======================= Admin: failed background jobs =======================

operations.get("/admin/jobs", async (req, res) => {
  const state = z.enum(["FAILED", "PENDING", "RUNNING", "DONE"]).default("FAILED").parse(req.query.state);
  const items = await prisma.outbox.findMany({ where: { state }, orderBy: { updatedAt: "desc" }, take: 100 });
  // Payloads can hold email addresses: show the topic and error, not the payload.
  res.json({ items: items.map((j) => ({ id: j.id, topic: j.topic, state: j.state, attempts: j.attempts, lastError: j.lastError, updatedAt: j.updatedAt })) });
});

operations.post("/admin/jobs/:id/replay", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const n = await prisma.outbox.updateMany({ where: { id, state: "FAILED" }, data: { state: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null } });
  if (!n.count) throw new AppError("CONFLICT", "Only failed jobs can be replayed");
  await audit({ actorId: req.user!.id, action: "job.replay", targetType: "outbox", targetId: id, correlationId: rid(req) });
  res.json({ id, state: "PENDING" });
});

// ======================= Delivery tasks =======================

const taskView = (t: { id: string; direction: string; status: string; assigneeId: string | null; failureReason: string | null; recipientName: string | null; version: number; slot: { startsAt: Date; endsAt: Date } | null; booking?: { id: string; reference: string } }) => ({
  id: t.id, direction: t.direction, status: t.status, assigneeId: t.assigneeId, failureReason: t.failureReason, recipientName: t.recipientName,
  window: t.slot ? { startsAt: t.slot.startsAt, endsAt: t.slot.endsAt } : null, version: t.version, booking: t.booking,
});

/** The van run sheet for a day, within the caller's branches. */
operations.get("/owner/tasks", async (req, res) => {
  const q = z.object({ organizationId: uuid, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().parse(req.query);
  const branchIds = await scopedBranchIds(req.user!.id, q.organizationId, rid(req));
  const start = new Date(Date.parse(`${q.date}T00:00:00Z`) - 5 * HOUR);
  const rows = await prisma.fulfillmentTask.findMany({
    where: { organizationId: q.organizationId, booking: { branchId: { in: branchIds } }, slot: { startsAt: { gte: start, lt: new Date(start.getTime() + 24 * HOUR) } } },
    include: { slot: true, booking: { select: { id: true, reference: true } } },
    orderBy: { slot: { startsAt: "asc" } },
  });
  res.json({ items: rows.map(taskView) });
});

operations.get("/owner/orders/:id/tasks", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const [rows, staff] = await Promise.all([
    prisma.fulfillmentTask.findMany({ where: { bookingId: b.id }, include: { slot: true }, orderBy: { direction: "asc" } }),
    prisma.membership.findMany({ where: { organizationId: b.organizationId, OR: [{ role: "OWNER" }, { branchIds: { has: b.branchId } }] }, include: { user: { select: { name: true } } } }),
  ]);
  res.json({ items: rows.map(taskView), staff: staff.map((m) => ({ userId: m.userId, name: m.user.name })) });
});

operations.post("/owner/tasks/:id", async (req, res) => {
  const t = await prisma.fulfillmentTask.findUnique({ where: { id: uuid.parse(req.params.id) }, include: { booking: { select: { branchId: true } } } });
  if (!t) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(req.user!.id, t.organizationId, { branchId: t.booking.branchId, requestId: rid(req) });
  const input = taskActionSchema.parse(req.body);
  await taskAction(t.id, req.user!.id, input);
  await audit({ actorId: req.user!.id, action: `task.${input.action}`, targetType: "booking", targetId: t.bookingId, correlationId: rid(req) });
  const fresh = await prisma.fulfillmentTask.findUniqueOrThrow({ where: { id: t.id }, include: { slot: true } });
  res.json(taskView(fresh));
});

operations.post("/owner/orders/:id/reschedule", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const input = rescheduleSchema.parse(req.body);
  await idempotent(req, res, `reschedule:${b.id}`, async () => {
    await reschedule(b.id, req.user!.id, input.direction, input.slotId);
    return { status: 200, body: { ok: true } };
  });
});

operations.post("/owner/orders/:id/no-show", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const input = noShowSchema.parse(req.body);
  if (!["CONFIRMED", "READY", "ACTIVE"].includes(b.status)) throw new AppError("CONFLICT", "No-shows can only be recorded on upcoming or active bookings");
  await recordNoShow(b.id, req.user!.id, input.party, input.note);
  res.status(201).json({ ok: true });
});

// ---------- Renter: van status and new times ----------

operations.get("/bookings/:id/van", requireAuth, async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  const rows = await prisma.fulfillmentTask.findMany({ where: { bookingId: b.id }, include: { slot: true }, orderBy: { direction: "asc" } });
  res.json({ items: rows.map((t) => ({ ...taskView(t), assigneeId: undefined, version: undefined })) });
});

const rescheduleOptions = async (b: { branchId: string; startAt: Date; endAt: Date }, query: unknown) => {
  const q = z.object({ direction: z.enum(["OUTBOUND", "RETURN"]), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().parse(query);
  const slots = await listSlots(b.branchId, q.direction, q.date);
  return { slots: slots.filter((s) => s.remaining > 0 && slotFits(b, q.direction, { ...s, branchId: b.branchId, direction: q.direction })) };
};

operations.get("/bookings/:id/reschedule-options", requireAuth, async (req, res) => {
  res.json(await rescheduleOptions(await loadRenterBooking(req.user!.id, String(req.params.id)), req.query));
});

operations.get("/owner/orders/:id/reschedule-options", async (req, res) => {
  res.json(await rescheduleOptions(await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req)), req.query));
});

operations.post("/bookings/:id/reschedule", requireAuth, async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  const input = rescheduleSchema.parse(req.body);
  await idempotent(req, res, `reschedule:${b.id}`, async () => {
    await reschedule(b.id, req.user!.id, input.direction, input.slotId);
    return { status: 200, body: { ok: true } };
  });
});
