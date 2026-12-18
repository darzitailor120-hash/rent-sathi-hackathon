-- CreateEnum
CREATE TYPE "PackageStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AllocationState" AS ENUM ('HELD', 'RESERVED', 'OUT', 'MAINTENANCE', 'BLOCKED', 'RELEASED');

-- CreateTable
CREATE TABLE "packages" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_ur" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "discount_bps" INTEGER NOT NULL DEFAULT 0,
    "status" "PackageStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_items" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "optional" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "package_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "state" "AllocationState" NOT NULL,
    "occupied_from" TIMESTAMPTZ NOT NULL,
    "occupied_until" TIMESTAMPTZ NOT NULL,
    "reason" TEXT,
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendation_events" (
    "id" UUID NOT NULL,
    "filters" JSONB NOT NULL,
    "result_ids" TEXT[],
    "result_count" INTEGER NOT NULL,
    "matcher" TEXT NOT NULL,
    "helpful" BOOLEAN,
    "clicked_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "packages_slug_key" ON "packages"("slug");

-- CreateIndex
CREATE INDEX "packages_status_branch_id_idx" ON "packages"("status", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "package_items_package_id_listing_id_key" ON "package_items"("package_id", "listing_id");

-- CreateIndex
CREATE INDEX "allocations_unit_id_occupied_from_idx" ON "allocations"("unit_id", "occupied_from");

-- CreateIndex
CREATE INDEX "recommendation_events_created_at_idx" ON "recommendation_events"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "units_organization_id_id_key" ON "units"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "packages" ADD CONSTRAINT "packages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packages" ADD CONSTRAINT "packages_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_organization_id_unit_id_fkey" FOREIGN KEY ("organization_id", "unit_id") REFERENCES "units"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===== Hand-written: Prisma does not model these =====

-- No two active claims on the same unit may overlap (half-open ranges). RELEASED rows are history.
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_valid_range" CHECK ("occupied_until" > "occupied_from");
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_no_overlap"
  EXCLUDE USING gist ("unit_id" WITH =, tstzrange("occupied_from", "occupied_until", '[)') WITH &&)
  WHERE ("state" <> 'RELEASED');

ALTER TABLE "packages" ADD CONSTRAINT "packages_discount_range" CHECK ("discount_bps" BETWEEN 0 AND 5000);
ALTER TABLE "packages" ADD CONSTRAINT "packages_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_quantity_range" CHECK ("quantity" BETWEEN 1 AND 50);
ALTER TABLE "recommendation_events" ADD CONSTRAINT "recommendation_events_count" CHECK ("result_count" >= 0);
