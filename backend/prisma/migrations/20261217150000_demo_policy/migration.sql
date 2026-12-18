-- Demo rental policy (spec §7): full refund before pickup and for owner cancellation.
INSERT INTO "policies" ("id", "version", "title", "body", "rules", "active")
VALUES (
  gen_random_uuid(),
  'demo-2026-12',
  'RentSathi demo rental policy',
  E'Cancel any time before pickup for a full refund of rent, fees and deposit.\nIf the supplier cancels, you get a full refund.\nAfter pickup, the return and inspection process applies.\nThe refundable deposit is returned after a clean return.\nYour hold lasts 10 minutes; nothing is reserved until payment is confirmed.',
  '{"fullRefundBeforePickup": true, "ownerCancellationFullRefund": true}',
  true
)
ON CONFLICT ("version") DO NOTHING;
