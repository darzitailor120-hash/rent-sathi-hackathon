-- Platform commission: the admin charges owners a percentage of each rented item's rent.
-- The percentage depends on the item's price (the daily rate the owner set; hourly rate if hourly only).
CREATE TABLE "commission_tiers" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "min_rate" INTEGER NOT NULL UNIQUE CHECK ("min_rate" >= 0),
  "percent_bps" INTEGER NOT NULL CHECK ("percent_bps" BETWEEN 0 AND 5000)
);
-- Starting tiers (editable in Admin > Settings): under Rs 2,000/day 10%, Rs 2,000-9,999 8%, Rs 10,000+ 5%.
INSERT INTO "commission_tiers" ("min_rate", "percent_bps") VALUES (0, 1000), (200000, 800), (1000000, 500);

-- Locked in when the booking is made, so later tier changes never touch existing bookings.
ALTER TABLE "booking_lines" ADD COLUMN "commission_bps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "booking_lines" ADD COLUMN "commission" INTEGER NOT NULL DEFAULT 0;
