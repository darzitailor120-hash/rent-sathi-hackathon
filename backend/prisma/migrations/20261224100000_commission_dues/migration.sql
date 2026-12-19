-- Owners whose unpaid commission goes over the admin's limit are suspended until they pay it down.
-- The flag marks a suspension made for dues, so paying lifts only that one, never an admin's manual suspension.
ALTER TABLE "organizations" ADD COLUMN "suspended_for_dues" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "commission_settings" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  -- Paisa. 0 turns automatic suspension off.
  "due_limit" INTEGER NOT NULL DEFAULT 500000 CHECK ("due_limit" >= 0)
);
INSERT INTO "commission_settings" DEFAULT VALUES;
