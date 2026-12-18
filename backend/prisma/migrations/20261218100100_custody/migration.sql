-- CreateEnum
CREATE TYPE "InspectionStage" AS ENUM ('PICKUP', 'RETURN');

-- CreateEnum
CREATE TYPE "ItemCondition" AS ENUM ('OK', 'DAMAGED', 'MISSING');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "ExtensionStatus" AS ENUM ('HELD', 'PAID', 'EXPIRED', 'CANCELLED');

-- AlterTable
ALTER TABLE "allocations" ADD COLUMN     "extension_id" UUID,
ADD COLUMN     "handed_over_at" TIMESTAMPTZ,
ADD COLUMN     "returned_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "claim_deadline" TIMESTAMPTZ,
ADD COLUMN     "completed_at" TIMESTAMPTZ,
ADD COLUMN     "handed_over_at" TIMESTAMPTZ,
ADD COLUMN     "handover_code_enc" TEXT,
ADD COLUMN     "returned_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "extension_id" UUID;

-- CreateTable
CREATE TABLE "inspections" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "stage" "InspectionStage" NOT NULL,
    "condition" "ItemCondition" NOT NULL,
    "accessories_expected" INTEGER NOT NULL,
    "accessories_counted" INTEGER NOT NULL,
    "meter_reading" TEXT,
    "notes" TEXT,
    "renter_note" TEXT,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "inspection_id" UUID,
    "dispute_id" UUID,
    "uploader_id" UUID NOT NULL,
    "uploader_role" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "caption" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "opened_by_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "unit_ids" UUID[],
    "requested_amount" INTEGER NOT NULL,
    "held_amount" INTEGER NOT NULL,
    "excess_amount" INTEGER NOT NULL,
    "response_deadline" TIMESTAMPTZ NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "awarded_amount" INTEGER,
    "resolution" TEXT,
    "decided_by_id" UUID,
    "decision_reason" TEXT,
    "resolved_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_responses" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "accepts" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extensions" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "old_end" TIMESTAMPTZ NOT NULL,
    "new_end" TIMESTAMPTZ NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "ExtensionStatus" NOT NULL DEFAULT 'HELD',
    "hold_expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "extensions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inspections_booking_id_unit_id_stage_key" ON "inspections"("booking_id", "unit_id", "stage");

-- CreateIndex
CREATE INDEX "evidence_booking_id_idx" ON "evidence"("booking_id");

-- CreateIndex
CREATE INDEX "disputes_status_response_deadline_idx" ON "disputes"("status", "response_deadline");

-- CreateIndex
CREATE INDEX "extensions_status_hold_expires_at_idx" ON "extensions"("status", "hold_expires_at");

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_extension_id_fkey" FOREIGN KEY ("extension_id") REFERENCES "extensions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_inspection_id_fkey" FOREIGN KEY ("inspection_id") REFERENCES "inspections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_responses" ADD CONSTRAINT "dispute_responses_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extensions" ADD CONSTRAINT "extensions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Hand-written rules ----------
ALTER TABLE "allocations" DROP CONSTRAINT "allocations_booking_states";
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_booking_states" CHECK ("booking_id" IS NULL OR "state" IN ('HELD', 'RESERVED', 'OUT', 'RETURNED', 'RELEASED'));
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_extension_needs_booking" CHECK ("extension_id" IS NULL OR "booking_id" IS NOT NULL);

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_counts" CHECK ("accessories_expected" >= 0 AND "accessories_counted" >= 0);

ALTER TABLE "disputes" ADD CONSTRAINT "disputes_amounts" CHECK (
  "requested_amount" > 0 AND "held_amount" >= 0 AND "excess_amount" >= 0
  AND "held_amount" + "excess_amount" = "requested_amount"
  AND ("awarded_amount" IS NULL OR ("awarded_amount" >= 0 AND "awarded_amount" <= "held_amount"))
);
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_resolved" CHECK (("status" = 'RESOLVED') = ("awarded_amount" IS NOT NULL AND "resolved_at" IS NOT NULL));

ALTER TABLE "extensions" ADD CONSTRAINT "extensions_window" CHECK ("new_end" > "old_end" AND "amount" >= 0);

-- Evidence is append-only: originals and their hashes can never change or disappear.
CREATE FUNCTION evidence_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'evidence is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER evidence_no_update BEFORE UPDATE OR DELETE ON "evidence" FOR EACH ROW EXECUTE FUNCTION evidence_immutable();

-- Inspections are never deleted; only the renter's disagreement note may be added later.
CREATE FUNCTION inspections_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'inspections are append-only'; END IF;
  IF (to_jsonb(NEW) - 'renter_note') IS DISTINCT FROM (to_jsonb(OLD) - 'renter_note') THEN
    RAISE EXCEPTION 'only the renter note of an inspection can change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inspections_guard BEFORE UPDATE OR DELETE ON "inspections" FOR EACH ROW EXECUTE FUNCTION inspections_guard();
