-- Email verification removed (product decision): drop pending verify tokens first.
DELETE FROM "verification_tokens" WHERE "purpose"::text = 'VERIFY_EMAIL';

-- AlterEnum
BEGIN;
CREATE TYPE "TokenPurpose_new" AS ENUM ('RESET_PASSWORD');
ALTER TABLE "verification_tokens" ALTER COLUMN "purpose" TYPE "TokenPurpose_new" USING ("purpose"::text::"TokenPurpose_new");
ALTER TYPE "TokenPurpose" RENAME TO "TokenPurpose_old";
ALTER TYPE "TokenPurpose_new" RENAME TO "TokenPurpose";
DROP TYPE "public"."TokenPurpose_old";
COMMIT;

-- AlterTable
ALTER TABLE "users" DROP COLUMN "email_verified_at",
DROP COLUMN "phone_verified_at";

