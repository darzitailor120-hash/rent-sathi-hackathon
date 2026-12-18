-- AlterTable
ALTER TABLE "extensions" ADD COLUMN     "discount_delta" INTEGER NOT NULL,
ADD COLUMN     "rent_delta" INTEGER NOT NULL;


ALTER TABLE "extensions" DROP CONSTRAINT "extensions_window";
ALTER TABLE "extensions" ADD CONSTRAINT "extensions_window" CHECK (
  "new_end" > "old_end" AND "rent_delta" >= 0 AND "discount_delta" >= 0 AND "amount" = "rent_delta" - "discount_delta" AND "amount" >= 0
);

-- Evidence stays immutable, except that an unlinked photo may be attached once to its inspection or claim.
CREATE OR REPLACE FUNCTION evidence_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'inspection_id' - 'dispute_id') = (to_jsonb(OLD) - 'inspection_id' - 'dispute_id')
     AND (OLD.inspection_id IS NULL OR OLD.inspection_id IS NOT DISTINCT FROM NEW.inspection_id)
     AND (OLD.dispute_id IS NULL OR OLD.dispute_id IS NOT DISTINCT FROM NEW.dispute_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'evidence is append-only';
END;
$$ LANGUAGE plpgsql;
