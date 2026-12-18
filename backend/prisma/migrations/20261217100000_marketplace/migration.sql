-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "UnitCondition" AS ENUM ('NEW', 'GOOD', 'FAIR', 'NEEDS_REPAIR');

-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('READY', 'MAINTENANCE', 'RETIRED');

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_ur" TEXT NOT NULL,
    "synonyms" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category_id" UUID,
    "slug" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_ur" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "specs" JSONB NOT NULL DEFAULT '{}',
    "accessories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hourly_rate" INTEGER,
    "daily_rate" INTEGER,
    "deposit" INTEGER NOT NULL DEFAULT 0,
    "min_duration_minutes" INTEGER NOT NULL DEFAULT 60,
    "prep_buffer_minutes" INTEGER NOT NULL DEFAULT 0,
    "turnaround_minutes" INTEGER NOT NULL DEFAULT 0,
    "self_pickup" BOOLEAN NOT NULL DEFAULT true,
    "delivery" BOOLEAN NOT NULL DEFAULT false,
    "delivery_fee" INTEGER NOT NULL DEFAULT 0,
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "rejection_reason" TEXT,
    "published_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_media" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "asset_tag" TEXT NOT NULL,
    "serial" TEXT,
    "condition" "UnitCondition" NOT NULL DEFAULT 'GOOD',
    "status" "UnitStatus" NOT NULL DEFAULT 'READY',
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "listings_slug_key" ON "listings"("slug");

-- CreateIndex
CREATE INDEX "listings_status_category_id_idx" ON "listings"("status", "category_id");

-- CreateIndex
CREATE INDEX "listings_organization_id_status_idx" ON "listings"("organization_id", "status");

-- CreateIndex
CREATE INDEX "listings_branch_id_idx" ON "listings"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "listings_organization_id_id_key" ON "listings"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "listing_media_object_key_key" ON "listing_media"("object_key");

-- CreateIndex
CREATE INDEX "listing_media_listing_id_sort_order_idx" ON "listing_media"("listing_id", "sort_order");

-- CreateIndex
CREATE INDEX "units_listing_id_status_idx" ON "units"("listing_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "units_organization_id_asset_tag_key" ON "units"("organization_id", "asset_tag");

-- CreateIndex
CREATE UNIQUE INDEX "favorites_user_id_listing_id_key" ON "favorites"("user_id", "listing_id");

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_media" ADD CONSTRAINT "listing_media_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_organization_id_listing_id_fkey" FOREIGN KEY ("organization_id", "listing_id") REFERENCES "listings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===== Hand-written SQL =====

-- Full-text search over English/Urdu titles and description ('simple' config: works for Urdu and Roman Urdu).
-- Queries must use the identical expression to hit this index.
CREATE INDEX "listings_search_idx" ON "listings" USING gin (
  to_tsvector('simple', coalesce("title_en", '') || ' ' || coalesce("title_ur", '') || ' ' || coalesce("description", ''))
);
-- Typo-tolerant title matching.
CREATE INDEX "listings_title_trgm_idx" ON "listings" USING gin ("title_en" gin_trgm_ops);

ALTER TABLE "listings"
  ADD CONSTRAINT "listings_money_nonneg" CHECK (
    "deposit" >= 0 AND "delivery_fee" >= 0
    AND ("hourly_rate" IS NULL OR "hourly_rate" > 0)
    AND ("daily_rate" IS NULL OR "daily_rate" > 0)),
  ADD CONSTRAINT "listings_durations" CHECK (
    "min_duration_minutes" BETWEEN 30 AND 43200
    AND "prep_buffer_minutes" BETWEEN 0 AND 10080
    AND "turnaround_minutes" BETWEEN 0 AND 10080),
  -- A published listing must offer at least one rate.
  ADD CONSTRAINT "listings_published_has_rate" CHECK (
    "status" <> 'PUBLISHED' OR "hourly_rate" IS NOT NULL OR "daily_rate" IS NOT NULL),
  ADD CONSTRAINT "listings_fulfillment" CHECK ("self_pickup" OR "delivery");

ALTER TABLE "units" ADD CONSTRAINT "units_asset_tag_nonblank" CHECK (length(trim("asset_tag")) > 0);
ALTER TABLE "listing_media" ADD CONSTRAINT "listing_media_dims" CHECK ("width" > 0 AND "height" > 0);

