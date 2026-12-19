// Renter checkout and bookings, owner orders, finance refund retries.
import express, { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  BOOKING_TABS, bookingListSchema, cancelSchema, createBookingSchema, prepChecklistSchema, quoteRequestSchema, type Address,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, requirePlatformRole, scopedBranchIds } from "../lib/authz";
import { audit } from "../lib/audit";
import { hit } from "../lib/rate-limit";
import { idempotent } from "../lib/idempotency";
import { decryptJson } from "../lib/secure";
import {
  activePolicy, branchHours, changePickup, cancelBooking, cancelPreview, confirmPayOnPickup, createBooking, createQuote, listSlots, quoteView, retryRefund, startPayment,
} from "../lib/booking";
import { handoverCodeOf, markReady, returnCashDeposit } from "../lib/custody";
import { invoicePdf, issueInvoice } from "../lib/invoice";
import { CASH } from "../lib/payments";

export const bookings = Router();
export { bookingView, loadOwnerBooking, loadRenterBooking, DETAIL_INCLUDE };
const rid = (req: express.Request) => String(req.id);
const uuid = z.string().uuid();

// Statuses after which the renter may see the exact pickup address.
const REVEALED = ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED"];

const DETAIL_INCLUDE = {
  lines: { include: { listing: { select: { slug: true, media: { select: { objectKey: true }, orderBy: { sortOrder: "asc" }, take: 1 } } } } },
  events: { orderBy: { createdAt: "asc" } },
  payments: { orderBy: { createdAt: "asc" } },
  refunds: { orderBy: { createdAt: "asc" }, include: { payment: { select: { purpose: true, provider: true } } } },
  invoice: { select: { number: true } },
  branch: { select: { name: true, city: true, area: true, addressLine: true, latitude: true, longitude: true } },
  organization: { select: { name: true, contactPhone: true } },
  renter: { select: { name: true } },
  outboundSlot: { select: { startsAt: true, endsAt: true } },
  returnSlot: { select: { startsAt: true, endsAt: true } },
  inspections: { orderBy: { createdAt: "asc" }, include: { evidence: { select: { id: true } } } },
  disputes: { orderBy: { createdAt: "asc" }, include: { responses: { orderBy: { createdAt: "asc" } }, evidence: { select: { id: true } } } },
  extensions: { orderBy: { createdAt: "asc" } },
  allocations: {
    // Released rows stay visible when they were released by a return (early returns free the rest of the window).
    where: { OR: [{ state: { not: "RELEASED" } }, { returnedAt: { not: null } }] },
    orderBy: { occupiedFrom: "asc" },
    select: { unitId: true, state: true, extensionId: true, returnedAt: true, unit: { select: { assetTag: true, listingId: true, listing: { select: { accessories: true } } } } },
  },
} satisfies Prisma.BookingInclude;
type Detail = Prisma.BookingGetPayload<{ include: typeof DETAIL_INCLUDE }>;

// The first photo of each booked listing, for lists and headers.
const LINE_PHOTO = { select: { title: true, quantity: true, listing: { select: { slug: true, media: { select: { objectKey: true }, orderBy: { sortOrder: "asc" }, take: 1 } } } } } satisfies Prisma.Booking$linesArgs;
type PhotoLine = { listing: { slug: string; media: { objectKey: string }[] } };
const photosOf = (lines: PhotoLine[]) => lines.flatMap((l) => (l.listing.media[0] ? [{ path: `/media/${l.listing.media[0].objectKey}`, slug: l.listing.slug }] : []));

/** One shape for renter and owner, with private fields only where each side may see them. */
function bookingView(b: Detail, viewer: "renter" | "owner") {
  const revealed = REVEALED.includes(b.status);
  const address = decryptJson<Address>(b.addressEnc);
  return {
    id: b.id, reference: b.reference, status: b.status, startAt: b.startAt, endAt: b.endAt,
    holdExpiresAt: b.status === "HELD" ? b.holdExpiresAt : null,
    outbound: b.outbound, returnMethod: b.returnMethod, outboundSlot: b.outboundSlot, returnSlot: b.returnSlot,
    lines: b.lines.map((l) => ({ listingId: l.listingId, title: l.title, quantity: l.quantity, method: l.method, rent: l.rent, deposit: l.deposit, slug: l.listing.slug, photo: photosOf([l])[0] ?? null })),
    money: { rent: b.rent, discount: b.discount, deliveryFee: b.deliveryFee, collectionFee: b.collectionFee, deposit: b.deposit, total: b.total, totalDue: b.totalDue, currency: b.currency },
    policyVersion: b.policyVersion, confirmedAt: b.confirmedAt, cancelledAt: b.cancelledAt, cancelledByRole: b.cancelledByRole, cancelReason: b.cancelReason,
    supplier: {
      name: b.organization.name, city: b.branch.city, area: b.branch.area,
      // Exact pickup point and phone only after confirmation.
      ...(revealed ? { branchName: b.branch.name, addressLine: b.branch.addressLine, latitude: b.branch.latitude, longitude: b.branch.longitude, phone: b.organization.contactPhone } : {}),
    },
    renter: viewer === "owner" ? { name: b.renter.name } : undefined,
    // The renter always sees their own address; the owner only once the booking is confirmed.
    deliveryAddress: viewer === "renter" || revealed ? address : null,
    timeline: b.events.map((e) => ({ type: e.type, at: e.createdAt })),
    paymentMethod: b.paymentMethod,
    cash: cashView(b),
    invoiceNumber: b.invoice?.number ?? null,
    payments: b.payments.map((p) => ({ purpose: p.purpose, amount: p.amount, status: p.status, method: p.provider === CASH ? "CASH" : "ONLINE" })),
    refunds: b.refunds.map((r) => ({ id: r.id, purpose: r.payment.purpose, amount: r.amount, status: r.status, reason: r.reason, attempts: r.attempts, createdAt: r.createdAt })),
    custody: custodyView(b, viewer),
    version: b.version,
  };
}

/** Pay on pickup: what the supplier still has to collect, or still has to give back. Null for online payments. */
function cashView(b: {
  paymentMethod: Detail["paymentMethod"]; payments: Pick<Detail["payments"][number], "provider" | "status" | "amount">[];
  refunds: { status: Detail["refunds"][number]["status"]; amount: number; payment: { provider: string } }[];
}) {
  if (b.paymentMethod !== "ON_PICKUP") return null;
  return {
    dueAtPickup: b.payments.filter((p) => p.provider === CASH && p.status === "PENDING").reduce((s, p) => s + p.amount, 0),
    depositToReturn: b.refunds.filter((r) => r.payment.provider === CASH && r.status === "PENDING").reduce((s, r) => s + r.amount, 0),
  };
}

/** Units, checklists, claims and extensions, shaped for the viewer. */
function custodyView(b: Detail, viewer: "renter" | "owner") {
  const units = new Map<string, { unitId: string; assetTag: string; listingId: string; state: string; returnedAt: Date | null; accessories: string[] }>();
  for (const a of b.allocations) {
    if (a.extensionId && units.has(a.unitId)) continue;
    units.set(a.unitId, { unitId: a.unitId, assetTag: a.unit.assetTag, listingId: a.unit.listingId, state: a.returnedAt ? "RETURNED" : a.state, returnedAt: a.returnedAt, accessories: a.unit.listing.accessories });
  }
  return {
    // The one-time pickup code is shown only to the renter, only while the order is ready.
    handoverCode: viewer === "renter" && b.status === "READY" ? handoverCodeOf(b) : null,
    handedOverAt: b.handedOverAt,
    returnedAt: b.returnedAt,
    claimDeadline: b.claimDeadline,
    units: [...units.values()],
    outstanding: [...units.values()].filter((u) => u.state === "OUT").length,
    inspections: b.inspections.map((i) => ({
      id: i.id, unitId: i.unitId, stage: i.stage, condition: i.condition, accessoriesExpected: i.accessoriesExpected, accessoriesCounted: i.accessoriesCounted,
      meterReading: i.meterReading, notes: i.notes, renterNote: i.renterNote, at: i.createdAt, evidenceIds: i.evidence.map((e) => e.id),
    })),
    disputes: b.disputes.map((d) => ({
      id: d.id, status: d.status, reason: d.reason, unitIds: d.unitIds, requestedAmount: d.requestedAmount, heldAmount: d.heldAmount,
      excessAmount: d.excessAmount, responseDeadline: d.responseDeadline, awardedAmount: d.awardedAmount, resolution: d.resolution,
      decisionReason: d.decisionReason, resolvedAt: d.resolvedAt, evidenceIds: d.evidence.map((e) => e.id),
      responses: d.responses.map((r) => ({ role: r.role, message: r.message, accepts: r.accepts, at: r.createdAt })),
    })),
    extensions: b.extensions.map((e) => ({ id: e.id, oldEnd: e.oldEnd, newEnd: e.newEnd, amount: e.amount, status: e.status, holdExpiresAt: e.holdExpiresAt })),
  };
}

async function loadRenterBooking(userId: string, id: string) {
  const b = await prisma.booking.findUnique({ where: { id: uuid.parse(id) }, include: DETAIL_INCLUDE });
  if (!b || b.renterId !== userId) throw new AppError("NOT_FOUND", "Not found");
  return b;
}

// ======================= Public helpers =======================

bookings.get("/policies/current", async (_req, res) => {
  const p = await activePolicy();
  res.json({ version: p.version, title: p.title, body: p.body });
});

const fulfillmentSchema = z.object({
  listingId: uuid.optional(),
  packageId: uuid.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict().refine((q) => !!q.listingId !== !!q.packageId, "Give a listing or a package");

/** What the checkout can offer for these items: pickup, delivery, fee, area and the day's van slots. */
bookings.get("/fulfillment", async (req, res) => {
  const q = fulfillmentSchema.parse(req.query);
  const listings = q.listingId
    ? await prisma.listing.findMany({ where: { id: q.listingId }, include: { branch: true } })
    : (await prisma.packageItem.findMany({ where: { packageId: q.packageId }, include: { listing: { include: { branch: true } } } })).map((i) => i.listing);
  if (!listings.length) throw new AppError("NOT_FOUND", "Not found");
  const branch = listings[0]!.branch;
  const delivery = listings.every((l) => l.delivery);
  const hours = await branchHours(branch.id);
  res.json({
    selfPickup: listings.every((l) => l.selfPickup),
    delivery,
    deliveryFee: Math.max(0, ...listings.map((l) => l.deliveryFee)),
    serviceRadiusKm: Math.round(branch.serviceRadiusM / 1000),
    city: branch.city,
    area: branch.area,
    // So checkout only offers times the branch is open (it is still checked again when pricing).
    openingHours: hours.openingHours,
    closed: hours.closed,
    outboundSlots: delivery ? await listSlots(branch.id, "OUTBOUND", q.date) : [],
    returnSlots: delivery ? await listSlots(branch.id, "RETURN", q.date) : [],
  });
});

// ======================= Renter =======================

bookings.use(["/quotes", "/bookings"], requireAuth);

bookings.post("/quotes", async (req, res) => {
  await hit(`quote:user:${req.user!.id}`, 60, 60);
  const input = quoteRequestSchema.parse(req.body);
  res.status(201).json(await createQuote(input, req.user!.id));
});

bookings.get("/quotes/:id", async (req, res) => {
  const q = await prisma.quote.findUnique({ where: { id: uuid.parse(req.params.id) }, include: { lines: true, branch: { include: { organization: true } } } });
  if (!q || q.renterId !== req.user!.id) throw new AppError("NOT_FOUND", "Not found");
  const policy = await prisma.policy.findUniqueOrThrow({ where: { version: q.policyVersion } });
  res.json(quoteView(q, q.branch, q.branch.organization.name, policy));
});

bookings.post("/bookings", async (req, res) => {
  await hit(`checkout:user:${req.user!.id}`, 20, 60);
  await hit(`checkout:ip:${req.ip}`, 60, 60);
  const input = createBookingSchema.parse(req.body);
  await idempotent(req, res, "booking.create", async () => {
    const b = await createBooking(input.quoteId, req.user!.id, input.policyVersion);
    return { status: 201, body: { bookingId: b.id, reference: b.reference, status: b.status, expiresAt: b.holdExpiresAt } };
  });
});

bookings.get("/bookings", async (req, res) => {
  const q = bookingListSchema.parse(req.query);
  const statuses = [...BOOKING_TABS[q.tab]];
  const rows = await prisma.booking.findMany({
    where: { renterId: req.user!.id, status: { in: statuses } },
    include: { lines: LINE_PHOTO, branch: { select: { city: true, area: true } }, organization: { select: { name: true } } },
    orderBy: q.tab === "upcoming" ? [{ startAt: "asc" }, { id: "asc" }] : [{ startAt: "desc" }, { id: "asc" }],
    ...(q.cursor ? { cursor: { id: uuid.parse(q.cursor) }, skip: 1 } : {}),
    take: q.limit + 1,
  });
  const items = rows.slice(0, q.limit).map((b) => ({
    id: b.id, reference: b.reference, status: b.status, startAt: b.startAt, endAt: b.endAt, totalDue: b.totalDue, paymentMethod: b.paymentMethod,
    holdExpiresAt: b.status === "HELD" ? b.holdExpiresAt : null,
    title: b.lines.map((l) => `${l.quantity} × ${l.title}`).join(", "), supplier: b.organization.name, city: b.branch.city, area: b.branch.area,
    outbound: b.outbound, returnMethod: b.returnMethod, photos: photosOf(b.lines).slice(0, 3),
  }));
  res.json({ items, nextCursor: rows.length > q.limit ? items.at(-1)!.id : null });
});

bookings.get("/bookings/:id", async (req, res) => {
  res.json(bookingView(await loadRenterBooking(req.user!.id, String(req.params.id)), "renter"));
});

bookings.post("/bookings/:id/payment", async (req, res) => {
  const id = uuid.parse(req.params.id);
  await idempotent(req, res, `booking.payment:${id}`, async () => ({ status: 200, body: await startPayment(id, req.user!.id) }));
});

/** Pay in cash when collecting: confirms the booking now, without an online payment. */
bookings.post("/bookings/:id/pay-on-pickup", async (req, res) => {
  const id = uuid.parse(req.params.id);
  await idempotent(req, res, `booking.pay-on-pickup:${id}`, async () => {
    await confirmPayOnPickup(id, req.user!.id);
    return { status: 200, body: bookingView(await loadRenterBooking(req.user!.id, id), "renter") };
  });
});

async function sendInvoice(res: express.Response, b: Detail) {
  if (!b.confirmedAt) throw new AppError("CONFLICT", "An invoice is issued once the booking is confirmed");
  // Bookings confirmed before invoices existed get theirs on first download.
  const inv = await prisma.$transaction((tx) => issueInvoice(tx, b.id));
  const pdf = await invoicePdf(inv.id);
  res.set({ "content-type": "application/pdf", "content-disposition": `inline; filename="${pdf.filename}"`, "cache-control": "private, no-store" });
  res.send(pdf.content);
}

bookings.get("/bookings/:id/invoice", async (req, res) => sendInvoice(res, await loadRenterBooking(req.user!.id, String(req.params.id))));

bookings.get("/bookings/:id/cancel-preview", async (req, res) => {
  const b = await prisma.booking.findUnique({ where: { id: uuid.parse(req.params.id) }, include: { payments: true, refunds: true } });
  if (!b || b.renterId !== req.user!.id) throw new AppError("NOT_FOUND", "Not found");
  const { _refundRows, ...preview } = await cancelPreview(b, "RENTER");
  void _refundRows;
  res.json(preview);
});

bookings.post("/bookings/:id/cancel", async (req, res) => {
  const id = uuid.parse(req.params.id);
  const input = cancelSchema.parse(req.body);
  await loadRenterBooking(req.user!.id, id);
  await idempotent(req, res, `booking.cancel:${id}`, async () => {
    await cancelBooking(id, req.user!.id, "RENTER", input.reason);
    return { status: 200, body: bookingView(await loadRenterBooking(req.user!.id, id), "renter") };
  });
});

bookings.get("/bookings/:id/receipt", async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  if (b.status === "HELD" || b.status === "EXPIRED") throw new AppError("CONFLICT", "A receipt is available once the booking is confirmed");
  const v = bookingView(b, "renter");
  res.json({
    reference: v.reference, issuedAt: new Date(), status: v.status, supplier: { name: v.supplier.name, city: v.supplier.city, area: v.supplier.area },
    renter: { name: (await prisma.user.findUniqueOrThrow({ where: { id: b.renterId }, select: { name: true } })).name },
    period: { start: v.startAt, end: v.endAt }, lines: v.lines, money: v.money, paymentMethod: v.paymentMethod, cash: v.cash, invoiceNumber: v.invoiceNumber, payments: v.payments, refunds: v.refunds, policyVersion: v.policyVersion,
  });
});

// ======================= Owner orders =======================

bookings.use("/owner/orders", requireAuth);

const ownerListSchema = z.object({
  organizationId: uuid,
  branchId: uuid.optional(),
  status: z.enum(["HELD", "CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED", "CANCELLED", "EXPIRED"]).optional(),
  // "open" = still needs someone to do something, "past" = finished or cancelled (latest first).
  view: z.enum(["open", "past"]).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
}).strict();
const PAST: Prisma.BookingWhereInput["status"] = { in: ["COMPLETED", "CANCELLED"] };
const OPEN: Prisma.BookingWhereInput["status"] = { notIn: ["COMPLETED", "CANCELLED", "EXPIRED"] };

bookings.get("/owner/orders", async (req, res) => {
  const q = ownerListSchema.parse(req.query);
  const branches = await scopedBranchIds(req.user!.id, q.organizationId, rid(req));
  if (q.branchId && !branches.includes(q.branchId)) await assertOrgAccess(req.user!.id, q.organizationId, { branchId: q.branchId, requestId: rid(req) });
  const rows = await prisma.booking.findMany({
    where: {
      organizationId: q.organizationId,
      branchId: { in: q.branchId ? [q.branchId] : branches },
      // Expired holds are noise for owners unless asked for.
      status: q.status ?? (q.view === "past" ? PAST : q.view === "open" ? OPEN : { notIn: ["EXPIRED"] }),
      ...(q.from || q.to ? { startAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
    },
    include: {
      lines: LINE_PHOTO, renter: { select: { name: true } }, branch: { select: { name: true } },
      payments: { select: { provider: true, status: true, amount: true } }, refunds: { select: { status: true, amount: true, payment: { select: { provider: true } } } },
    },
    orderBy: [{ startAt: q.view === "past" ? "desc" : "asc" }, { id: "asc" }],
    take: 200,
  });
  res.json({
    items: rows.map((b) => ({
      id: b.id, reference: b.reference, status: b.status, startAt: b.startAt, endAt: b.endAt, total: b.total, deposit: b.deposit, paymentMethod: b.paymentMethod,
      outbound: b.outbound, returnMethod: b.returnMethod, renter: b.renter.name, branch: b.branch.name,
      title: b.lines.map((l) => `${l.quantity} × ${l.title}`).join(", "),
      photos: photosOf(b.lines).slice(0, 3), cash: cashView(b),
    })),
  });
});

async function loadOwnerBooking(userId: string, id: string, requestId: string) {
  const b = await prisma.booking.findUnique({ where: { id: uuid.parse(id) }, include: DETAIL_INCLUDE });
  if (!b) throw new AppError("NOT_FOUND", "Not found");
  await assertOrgAccess(userId, b.organizationId, { branchId: b.branchId, requestId });
  return b;
}

bookings.get("/owner/orders/:id", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const units = await prisma.allocation.findMany({ where: { bookingId: b.id, state: { not: "RELEASED" } }, select: { state: true, unit: { select: { assetTag: true, listingId: true } } } });
  res.json({ ...bookingView(b, "owner"), units: units.map((u) => ({ assetTag: u.unit.assetTag, listingId: u.unit.listingId, state: u.state })) });
});

bookings.post("/owner/orders/:id/change-pickup", async (req, res) => {
  const actorId = req.user!.id;
  const { id } = await loadOwnerBooking(actorId, String(req.params.id), rid(req));
  const { startAt, version } = z.object({
    startAt: z.union([z.literal("earliest"), z.string().datetime({ offset: true }).transform((value) => new Date(value))]),
    version: z.number().int().positive(),
  }).strict().parse(req.body);
  await idempotent(req, res, `change-pickup:${id}`, async () => {
    await changePickup(id, actorId, version, startAt);
    return { status: 200, body: bookingView(await loadOwnerBooking(actorId, id, rid(req)), "owner") };
  });
});

bookings.post("/owner/orders/:id/ready", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  await markReady(b.id, req.user!.id, prepChecklistSchema.parse(req.body ?? {}));
  await audit({ actorId: req.user!.id, action: "booking.ready", targetType: "booking", targetId: b.id, correlationId: rid(req) });
  res.json(bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner"));
});

bookings.get("/owner/orders/:id/invoice", async (req, res) => sendInvoice(res, await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req))));

/** Pay on pickup: the supplier records that the cash deposit went back to the renter. */
bookings.post("/owner/orders/:id/deposit-returned", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  await idempotent(req, res, `deposit-returned:${b.id}`, async () => {
    await returnCashDeposit(b.id, req.user!.id);
    return { status: 200, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

bookings.get("/owner/orders/:id/cancel-preview", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const { _refundRows, ...preview } = await cancelPreview(b as never, "OWNER");
  void _refundRows;
  res.json(preview);
});

bookings.post("/owner/orders/:id/cancel", async (req, res) => {
  const input = z.object({ reason: z.string().trim().min(5).max(300) }).strict().parse(req.body);
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  await idempotent(req, res, `owner.cancel:${b.id}`, async () => {
    await cancelBooking(b.id, req.user!.id, "OWNER", input.reason);
    await audit({ actorId: req.user!.id, action: "booking.owner_cancel", targetType: "booking", targetId: b.id, reason: input.reason, correlationId: rid(req) });
    return { status: 200, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

// ======================= Finance =======================

bookings.use("/finance", requireAuth, requirePlatformRole("FINANCE", "ADMIN"));

bookings.get("/finance/refunds", async (req, res) => {
  const status = z.enum(["PENDING", "FAILED", "SUCCEEDED"]).default("FAILED").parse(req.query.status);
  const items = await prisma.refund.findMany({
    where: { status }, orderBy: { createdAt: "desc" }, take: 100,
    include: { booking: { select: { reference: true } }, payment: { select: { purpose: true } } },
  });
  res.json({ items: items.map((r) => ({ id: r.id, reference: r.booking.reference, purpose: r.payment.purpose, amount: r.amount, status: r.status, attempts: r.attempts, lastError: r.lastError, createdAt: r.createdAt })) });
});

bookings.post("/finance/refunds/:id/retry", async (req, res) => {
  const id = uuid.parse(req.params.id);
  await idempotent(req, res, `refund.retry:${id}`, async () => ({ status: 200, body: { status: await retryRefund(id, req.user!.id) } }));
});
