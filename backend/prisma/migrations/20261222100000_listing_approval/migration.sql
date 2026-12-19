CREATE TABLE "listing_settings" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "approval_required" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "listing_settings" DEFAULT VALUES;
