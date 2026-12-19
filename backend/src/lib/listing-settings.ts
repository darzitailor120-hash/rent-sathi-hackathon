import { prisma } from "./db";

export async function listingApprovalRequired() {
  const settings = await prisma.listingSettings.findUniqueOrThrow({ where: { id: 1 } });
  return settings.approvalRequired;
}
