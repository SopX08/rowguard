# Local migration failure and recovery

This increment protects saved report history during a failed **local SQLite** upgrade. It does not implement automatic deletion or a retention period. Production migration files remain unchanged and append-only.

## Startup contract

`npm start` calls `openDatabase` before creating the HTTP listener. Startup uses `BEGIN IMMEDIATE` to group legacy adoption, every pending SQL file, and the migration ledger entries into one transaction. Failure rolls back the entire pending batch, closes the adapter, and throws a diagnostic naming the failing migration (with the original error as its cause). No partially initialized adapter is returned.

The applied migration ledger must be an ordered prefix of the available filenames. An older or incomplete checkout, a missing baseline, or a ledger gap now stops startup rather than serving an unknown schema. This is a filename/order check, **not a content checksum**: editing an already applied SQL file is still prohibited and is not detected automatically. Never delete ledger rows to force a replay.

A trusted in-process `migrationDirectory` option exists solely for isolated test fixtures. The server exposes no request parameter or environment setting for selecting migrations. The normal source-controlled `drizzle/` directory remains the default.

## Evidence

Seven new `test/migrations.test.mjs` cases use disposable synthetic databases:

- Failure after schema and row changes restores every original report field, request fingerprint, sequence value, schema definition and legacy ledger state.
- Failure in a later pending migration also rolls back an earlier pending migration and its ledger entry.
- Fresh-database failure leaves no partial application tables or ledger.
- A database from a newer checkout, a ledger gap, missing baseline and missing directory fail closed without modifying saved data.
- Correcting an **unapplied synthetic fixture** permits restart exactly once. Matching implicit/explicit orders-v1 retries return 200, changed-payload retries return 409, and a new inventory report persists.
- The real `src/server.mjs` entry point exits nonzero without a listening message on failure. Corrected restart serves the dashboard/API and retains both contract histories after another restart.

The full local suite passed **60 tests**, with syntax, build and artifact validation. Browser QA separately saved orders/inventory samples, reloaded history, and reopened reports using the normal dashboard. Browser QA also verified both saved histories after a complete local server stop/start, and reopened the saved inventory report while Orders v1 was selected. See the matching CI result for remote verification.

![Actual local dashboard after server restart, showing both saved contract histories](screenshots/restart-dec27.jpg)

## Operator recovery and limits

Keep a separate recoverable backup and a matching source revision before an upgrade. On failure, preserve the original database and error, restore a complete compatible checkout, and inspect the failed **unapplied** migration. Validate a correction against a disposable copy first. If any environment has already applied that migration, use a reviewed forward migration rather than editing history. Do not assume rollback makes arbitrary destructive SQL safe.

These tests cover SQLite transaction failures and process startup/restart, not power loss, filesystem corruption, disk-full behavior or hosted D1 migration rollback. Journal-mode changes occur before the migration transaction; the tests compare application schema/data, not byte-for-byte database files. No private deployment was changed.

## CI maintenance

The workflow pins the official checkout v5 and setup-node v6 commits whose action metadata declares Node 24. The installed project runtime remains Node 24. Checkout credentials are not persisted, permissions remain contents-read, package-manager caching is explicitly disabled (no dependencies/lockfile), and the test job has a ten-minute limit. The pinned sources are linked in `.github/workflows/ci.yml`; updating an action requires reviewing its official metadata and running CI.

## Learning exercise

Before describing this work in an interview, run the migration tests and explain why SQL changes and their ledger entries must commit together, why replay fingerprints must survive an upgrade, and why an older application should refuse an unfamiliar schema. Extend one synthetic failure case yourself and document your observation. ChatGPT/Codex implemented and tested this increment on Sophia’s behalf; these are not claims of her personal testing or authorship.
