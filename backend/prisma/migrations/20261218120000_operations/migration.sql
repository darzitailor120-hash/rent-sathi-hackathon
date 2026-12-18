-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('SCHEDULED', 'DISPATCHED', 'ARRIVED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');

-- CreateTable
CREATE TABLE "branch_closures" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_closures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfillment_tasks" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "direction" "SlotDirection" NOT NULL,
    "slot_id" UUID,
    "status" "TaskStatus" NOT NULL DEFAULT 'SCHEDULED',
    "assignee_id" UUID,
    "dispatched_at" TIMESTAMPTZ,
    "arrived_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "failed_at" TIMESTAMPTZ,
    "failure_reason" TEXT,
    "recipient_name" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "fulfillment_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "provider_ref" TEXT,
    "account_last4" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_items" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "payout_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_accounts" (
    "organization_id" UUID NOT NULL,
    "account_title" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "iban_enc" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payout_accounts_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "issues" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_closures_branch_id_date_key" ON "branch_closures"("branch_id", "date");

-- CreateIndex
CREATE INDEX "fulfillment_tasks_organization_id_status_idx" ON "fulfillment_tasks"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "fulfillment_tasks_booking_id_direction_key" ON "fulfillment_tasks"("booking_id", "direction");

-- CreateIndex
CREATE INDEX "payouts_organization_id_created_at_idx" ON "payouts"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payout_items_booking_id_key" ON "payout_items"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_runs_day_key" ON "reconciliation_runs"("day");

-- AddForeignKey
ALTER TABLE "branch_closures" ADD CONSTRAINT "branch_closures_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfillment_tasks" ADD CONSTRAINT "fulfillment_tasks_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfillment_tasks" ADD CONSTRAINT "fulfillment_tasks_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "delivery_slots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------- Hand-written rules ----------
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_amount" CHECK ("amount" > 0);
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_amount" CHECK ("amount" > 0);
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_org_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT;
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_org_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT;
ALTER TABLE "fulfillment_tasks" ADD CONSTRAINT "fulfillment_tasks_org_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT;
ALTER TABLE "branch_closures" ADD CONSTRAINT "branch_closures_date" CHECK ("date" ~ '^\d{4}-\d{2}-\d{2}$');
ALTER TABLE "reconciliation_runs" ADD CONSTRAINT "reconciliation_runs_day" CHECK ("day" ~ '^\d{4}-\d{2}-\d{2}$');
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_last4" CHECK ("last4" ~ '^[0-9A-Z]{4}$');
