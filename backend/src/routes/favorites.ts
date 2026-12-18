import { Router } from "express";
import { prisma } from "../lib/db";
import { AppError } from "../lib/errors";
import { requireAuth } from "../lib/session";

export const favorites = Router();
favorites.use("/me/favorites", requireAuth);

/** Saved items sync across devices because they live in the database. Archived ones are flagged. */
favorites.get("/me/favorites", async (req, res) => {
  const rows = await prisma.favorite.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      listing: {
        select: {
          id: true, slug: true, titleEn: true, titleUr: true, status: true, hourlyRate: true, dailyRate: true, deposit: true,
          branch: { select: { city: true, area: true } },
          organization: { select: { name: true, approvalStatus: true, suspendedAt: true } },
          media: { take: 1, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { objectKey: true } },
        },
      },
    },
  });
  res.json({
    items: rows.map(({ listing: l, createdAt }) => {
      const available = l.status === "PUBLISHED" && l.organization.approvalStatus === "APPROVED" && !l.organization.suspendedAt;
      return {
        listingId: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr, city: l.branch.city, area: l.branch.area,
        ownerName: l.organization.name, hourlyRate: l.hourlyRate, dailyRate: l.dailyRate, deposit: l.deposit,
        // Only expose the photo while it's publicly visible.
        photo: available && l.media[0] ? `/media/${l.media[0].objectKey}` : null,
        available, savedAt: createdAt,
      };
    }),
  });
});

favorites.put("/me/favorites/:listingId", async (req, res) => {
  const listingId = String(req.params.listingId);
  const l = await prisma.listing.findUnique({ where: { id: listingId }, select: { status: true } });
  if (!l || l.status !== "PUBLISHED") throw new AppError("NOT_FOUND", "Listing not found");
  await prisma.favorite.upsert({
    where: { userId_listingId: { userId: req.user!.id, listingId } },
    update: {},
    create: { userId: req.user!.id, listingId },
  });
  res.status(204).end();
});

favorites.delete("/me/favorites/:listingId", async (req, res) => {
  await prisma.favorite.deleteMany({ where: { userId: req.user!.id, listingId: String(req.params.listingId) } });
  res.status(204).end();
});
