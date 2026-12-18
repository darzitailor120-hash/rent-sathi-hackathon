-- Pay on pickup, emailed invoices and the two account types (user, owner).
CREATE TYPE "AccountType" AS ENUM ('USER', 'OWNER');
ALTER TABLE "users" ADD COLUMN "account_type" "AccountType" NOT NULL DEFAULT 'USER';
UPDATE "users" SET "account_type" = 'OWNER' WHERE "id" IN (SELECT "user_id" FROM "memberships");

CREATE TYPE "PaymentMethod" AS ENUM ('ONLINE', 'ON_PICKUP');
ALTER TABLE "bookings" ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'ONLINE';

-- One invoice per booking, numbered by the database so two confirmations never share a number.
CREATE SEQUENCE "invoice_number_seq";
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "booking_id" UUID NOT NULL,
    "data" JSONB NOT NULL,
    "issued_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");
CREATE UNIQUE INDEX "invoices_booking_id_key" ON "invoices"("booking_id");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
