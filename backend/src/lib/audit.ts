import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

export function audit(
  e: { actorId?: string | null; action: string; targetType: string; targetId?: string | null; reason?: string; change?: Prisma.InputJsonValue; correlationId?: string },
  tx: Prisma.TransactionClient = prisma,
) {
  return tx.auditEvent.create({ data: { ...e, actorId: e.actorId ?? null } });
}
