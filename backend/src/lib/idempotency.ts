// Idempotency-Key handling for booking, payment and refund actions (spec §9).
// Same key + same input → the saved response is replayed. Same key + different input → 422.
import type { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";
import { sha256 } from "./crypto";

export async function idempotent(
  req: Request,
  res: Response,
  action: string,
  run: () => Promise<{ status: number; body: unknown }>,
) {
  const key = req.get("idempotency-key");
  if (!key || !/^[\w-]{8,100}$/.test(key)) {
    throw new AppError("VALIDATION_FAILED", "An Idempotency-Key header is required", { "idempotency-key": ["Send a unique key (8–100 letters, digits, - or _)"] });
  }
  const actorId = req.user!.id;
  const requestHash = sha256(`${req.method} ${req.originalUrl}\n${JSON.stringify(req.body ?? {})}`);

  const existing = await prisma.idempotencyKey.findUnique({ where: { actorId_action_key: { actorId, action, key } } });
  if (existing) return replay(res, existing, requestHash);

  let record;
  try {
    record = await prisma.idempotencyKey.create({ data: { actorId, action, key, requestHash } });
  } catch (e) {
    // Two identical requests raced: the loser replays (or waits for) the winner.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const won = await prisma.idempotencyKey.findUniqueOrThrow({ where: { actorId_action_key: { actorId, action, key } } });
      return replay(res, won, requestHash);
    }
    throw e;
  }

  try {
    const out = await run();
    await prisma.idempotencyKey.update({ where: { id: record.id }, data: { responseCode: out.status, responseBody: out.body as Prisma.InputJsonValue } });
    res.status(out.status).json(out.body);
  } catch (e) {
    // Failed attempts aren't saved, so the client can fix the problem and retry with the same key.
    await prisma.idempotencyKey.delete({ where: { id: record.id } }).catch(() => {});
    throw e;
  }
}

function replay(res: Response, rec: { requestHash: string; responseCode: number | null; responseBody: unknown }, requestHash: string) {
  if (rec.requestHash !== requestHash) {
    throw new AppError("VALIDATION_FAILED", "This Idempotency-Key was already used for a different request", { "idempotency-key": ["Use a new key for a new request"] });
  }
  if (rec.responseCode === null) throw new AppError("CONFLICT", "The same request is still being processed. Try again in a moment.");
  res.setHeader("idempotent-replay", "true");
  res.status(rec.responseCode).json(rec.responseBody);
}
