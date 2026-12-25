-- Append-only: existing v0.1 rows and idempotency fingerprints are untouched.
-- Keep this storage boundary aligned with the server's explicit contract catalog.
CREATE TRIGGER runs_contract_insert
BEFORE INSERT ON runs
WHEN NEW.contract NOT IN ('orders-v1', 'inventory-v1')
BEGIN
  SELECT RAISE(ABORT, 'Unsupported data contract');
END;
--> statement-breakpoint
CREATE TRIGGER runs_contract_update
BEFORE UPDATE OF contract ON runs
WHEN NEW.contract NOT IN ('orders-v1', 'inventory-v1')
BEGIN
  SELECT RAISE(ABORT, 'Unsupported data contract');
END;
