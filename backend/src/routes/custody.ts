// Handover, returns, inspections, evidence, claims, disputes and extensions (phase 4a).
import express, { Router } from "express";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  claimSchema, disputeResponseSchema, extendSchema, handoverSchema, renterNoteSchema, resolveDisputeSchema, returnSchema,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";
import { assertOrgAccess, requirePlatformRole } from "../lib/authz";
import { audit } from "../lib/audit";
import { hit } from "../lib/rate-limit";
import { idempotent } from "../lib/idempotency";
import { getObject, newKey, putObject } from "../lib/storage";
import { PHOTO_MAX_BYTES } from "../lib/uploads";
import {
  addRenterNote, handover, openClaim, previewExtension, recordReturn, requestExtension, resolve, respond, settleClean,
} from "../lib/custody";
import { bookingView, loadOwnerBooking, loadRenterBooking } from "./bookings";

export const custody = Router();
const rid = (req: express.Request) => String(req.id);
const uuid = z.string().uuid();
const raw = express.raw({ type: () => true, limit: PHOTO_MAX_BYTES + 1 });

custody.use(["/bookings", "/owner/orders", "/owner/disputes", "/disputes", "/evidence", "/admin/disputes"], requireAuth);

// ======================= Evidence =======================

const badPhoto = (m: string) => new AppError("VALIDATION_FAILED", m, { file: [m] });

/** Checks the real bytes and stores the original unmodified with its SHA-256 (spec §7). */
async function storeEvidence(body: unknown, bookingId: string, uploaderId: string, uploaderRole: "RENTER" | "OWNER", extra: { disputeId?: string; caption?: string }) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
  if (!buf.length) throw badPhoto("Empty file");
  if (buf.length > PHOTO_MAX_BYTES) throw badPhoto("Photos must be 8 MB or smaller");
  let format: string | undefined;
  try {
    format = (await sharp(buf, { limitInputPixels: 50_000_000 }).metadata()).format;
  } catch {
    throw badPhoto("This file is not a readable image");
  }
  const kind = ({ jpeg: ["jpg", "image/jpeg"], png: ["png", "image/png"], webp: ["webp", "image/webp"] } as const)[format as "jpeg" | "png" | "webp"];
  if (!kind) throw badPhoto("Use a JPEG, PNG or WebP photo");
  await hit(`evidence:${uploaderId}`, 120, 3600);
  const key = newKey("evidence", kind[0]);
  await putObject(key, buf);
  const e = await prisma.evidence.create({
    data: {
      bookingId, uploaderId, uploaderRole, objectKey: key, mimeType: kind[1], sizeBytes: buf.length,
      sha256: createHash("sha256").update(buf).digest("hex"), disputeId: extra.disputeId ?? null, caption: extra.caption ?? null,
    },
  });
  return { id: e.id, sha256: e.sha256, createdAt: e.createdAt };
}

const evidenceQuery = z.object({ disputeId: uuid.optional(), caption: z.string().trim().max(200).optional() }).strict();

custody.post("/bookings/:id/evidence", raw, async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  const q = evidenceQuery.parse(req.query);
  if (q.disputeId && !b.disputes.some((d) => d.id === q.disputeId && d.status === "OPEN")) throw new AppError("NOT_FOUND", "Not found");
  res.status(201).json(await storeEvidence(req.body, b.id, req.user!.id, "RENTER", q));
});

custody.post("/owner/orders/:id/evidence", raw, async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const q = evidenceQuery.parse(req.query);
  if (q.disputeId && !b.disputes.some((d) => d.id === q.disputeId && d.status === "OPEN")) throw new AppError("NOT_FOUND", "Not found");
  res.status(201).json(await storeEvidence(req.body, b.id, req.user!.id, "OWNER", q));
});

/**
 * Evidence is private: the renter, staff of the booking's branch, and support/admin only.
 * Anyone else gets 404 and the attempt is audited (U15).
 */
custody.get("/evidence/:id", async (req, res) => {
  const e = await prisma.evidence.findUnique({ where: { id: uuid.parse(req.params.id) }, include: { booking: true } });
  if (!e) throw new AppError("NOT_FOUND", "Not found");
  const u = req.user!;
  const platform = u.platformRoles.some((r) => r === "SUPPORT" || r === "ADMIN");
  if (e.booking.renterId !== u.id && !platform) {
    await assertOrgAccess(u.id, e.booking.organizationId, { branchId: e.booking.branchId, requestId: rid(req) });
  }
  if (platform && e.booking.renterId !== u.id) {
    await audit({ actorId: u.id, action: "evidence.viewed", targetType: "evidence", targetId: e.id, correlationId: rid(req) });
  }
  // Our apps show these in <img> from sibling origins; Helmet's same-origin default would block them.
  res.set({ "cross-origin-resource-policy": "same-site", "content-type": e.mimeType, "cache-control": "private, max-age=300", "x-content-sha256": e.sha256, "content-disposition": "inline" });
  res.send(await getObject(e.objectKey));
});

// ======================= Owner: handover, returns, inspection, claims =======================

custody.post("/owner/orders/:id/handover", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const input = handoverSchema.parse(req.body);
  await idempotent(req, res, `handover:${b.id}`, async () => {
    await handover(b.id, req.user!.id, input);
    return { status: 200, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

custody.post("/owner/orders/:id/return", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const input = returnSchema.parse(req.body);
  await idempotent(req, res, `return:${b.id}`, async () => {
    await recordReturn(b.id, req.user!.id, input);
    return { status: 200, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

custody.post("/owner/orders/:id/inspection/clear", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  await idempotent(req, res, `inspection-clear:${b.id}`, async () => {
    await settleClean(b.id, req.user!.id);
    await audit({ actorId: req.user!.id, action: "inspection.cleared", targetType: "booking", targetId: b.id, correlationId: rid(req) });
    return { status: 200, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

custody.post("/owner/orders/:id/claim", async (req, res) => {
  const b = await loadOwnerBooking(req.user!.id, String(req.params.id), rid(req));
  const input = claimSchema.parse(req.body);
  await idempotent(req, res, `claim:${b.id}`, async () => {
    await openClaim(b.id, req.user!.id, input);
    return { status: 201, body: bookingView(await loadOwnerBooking(req.user!.id, b.id, rid(req)), "owner") };
  });
});

custody.post("/owner/disputes/:id/responses", async (req, res) => {
  const d = await prisma.dispute.findUnique({ where: { id: uuid.parse(req.params.id) } });
  if (!d) throw new AppError("NOT_FOUND", "Not found");
  await loadOwnerBooking(req.user!.id, d.bookingId, rid(req));
  const input = disputeResponseSchema.parse(req.body);
  if (input.accept) throw new AppError("FORBIDDEN", "Only the renter can accept a claim");
  await respond(d.id, req.user!.id, "OWNER", input.message, false);
  res.status(201).json(bookingView(await loadOwnerBooking(req.user!.id, d.bookingId, rid(req)), "owner"));
});

// ======================= Renter: notes, disputes, extensions =======================

custody.post("/bookings/:id/inspections/:unitId/:stage/note", async (req, res) => {
  const stage = z.enum(["PICKUP", "RETURN"]).parse(String(req.params.stage).toUpperCase());
  const { note } = renterNoteSchema.parse(req.body);
  await addRenterNote(uuid.parse(req.params.id), req.user!.id, uuid.parse(req.params.unitId), stage, note);
  res.status(201).json(bookingView(await loadRenterBooking(req.user!.id, String(req.params.id)), "renter"));
});

custody.post("/disputes/:id/responses", async (req, res) => {
  const d = await prisma.dispute.findUnique({ where: { id: uuid.parse(req.params.id) }, include: { booking: true } });
  if (!d || d.booking.renterId !== req.user!.id) throw new AppError("NOT_FOUND", "Not found");
  const input = disputeResponseSchema.parse(req.body);
  await idempotent(req, res, `dispute-response:${d.id}`, async () => {
    await respond(d.id, req.user!.id, "RENTER", input.message, input.accept);
    return { status: 201, body: bookingView(await loadRenterBooking(req.user!.id, d.bookingId), "renter") };
  });
});

custody.get("/bookings/:id/extend-preview", async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  const { newEnd } = extendSchema.parse(req.query);
  res.json(await previewExtension(b.id, newEnd));
});

custody.post("/bookings/:id/extend", async (req, res) => {
  const b = await loadRenterBooking(req.user!.id, String(req.params.id));
  const { newEnd } = extendSchema.parse(req.body);
  await idempotent(req, res, `extend:${b.id}`, async () => ({ status: 201, body: await requestExtension(b.id, req.user!.id, newEnd) }));
});

// ======================= Admin: disputed returns =======================

custody.use("/admin/disputes", requirePlatformRole("ADMIN", "SUPPORT"));

custody.get("/admin/disputes", async (req, res) => {
  const status = z.enum(["OPEN", "RESOLVED"]).default("OPEN").parse(req.query.status);
  const rows = await prisma.dispute.findMany({
    where: { status },
    orderBy: { responseDeadline: "asc" },
    take: 100,
    include: {
      booking: { select: { id: true, reference: true, deposit: true, organization: { select: { name: true } }, renter: { select: { name: true } } } },
      responses: { orderBy: { createdAt: "asc" } },
      evidence: { select: { id: true } },
    },
  });
  const inspections = await prisma.inspection.findMany({
    where: { bookingId: { in: rows.map((d) => d.bookingId) } },
    include: { evidence: { select: { id: true } } },
    orderBy: { createdAt: "asc" },
  });
  res.json({
    items: rows.map((d) => ({
      id: d.id, status: d.status, reason: d.reason, requestedAmount: d.requestedAmount, heldAmount: d.heldAmount, excessAmount: d.excessAmount,
      awardedAmount: d.awardedAmount, resolution: d.resolution, decisionReason: d.decisionReason, responseDeadline: d.responseDeadline, createdAt: d.createdAt,
      booking: { id: d.booking.id, reference: d.booking.reference, deposit: d.booking.deposit, supplier: d.booking.organization.name, renter: d.booking.renter.name },
      responses: d.responses.map((r) => ({ role: r.role, message: r.message, accepts: r.accepts, at: r.createdAt })),
      evidenceIds: d.evidence.map((e) => e.id),
      inspections: inspections.filter((i) => i.bookingId === d.bookingId && d.unitIds.includes(i.unitId)).map((i) => ({
        unitId: i.unitId, stage: i.stage, condition: i.condition, accessoriesExpected: i.accessoriesExpected, accessoriesCounted: i.accessoriesCounted,
        notes: i.notes, renterNote: i.renterNote, evidenceIds: i.evidence.map((e) => e.id),
      })),
    })),
  });
});

/** Only admins decide; the owner who raised the claim never can (spec §2). */
custody.post("/admin/disputes/:id/resolve", requirePlatformRole("ADMIN"), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const input = resolveDisputeSchema.parse(req.body);
  const d = await prisma.dispute.findUnique({ where: { id }, include: { booking: true } });
  if (!d) throw new AppError("NOT_FOUND", "Not found");
  const member = await prisma.membership.findUnique({ where: { userId_organizationId: { userId: req.user!.id, organizationId: d.booking.organizationId } } });
  if (member || d.booking.renterId === req.user!.id) throw new AppError("FORBIDDEN", "You can't decide a claim you're part of");
  await idempotent(req, res, `dispute-resolve:${id}`, async () => {
    await resolve(id, input.awardedAmount, req.user!.id, "DECIDED", input.reason);
    return { status: 200, body: { ok: true } };
  });
});
