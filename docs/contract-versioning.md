# Contract versioning: v0.2 learning notes

This increment was implemented and verified by ChatGPT/Codex on Sophia Xu’s behalf. These notes describe the artifact and provide exercises; they do not claim Sophia personally did the work.

## Why a version belongs to the request and the saved result

An inventory quantity is a whole-number stock count; an order amount is a decimal currency amount. Shared CSV parsing is appropriate, but silently guessing the business contract from headers would make retries and historical reports ambiguous. The server resolves an explicit allowlisted version before validation. The browser selector affects new requests only. SQL summaries, saved JSON and downloaded reports retain the original version.

The existing orders-v1 default and fingerprint serialization are unchanged. Adding the explicit orders-v1 field to an old request therefore recovers the original stored result. A genuinely different valid contract payload must use a different key. Unknown versions fail before writes. All rules are fixed application code, not evaluated user expressions.

## Migration tradeoff

The original runs table already stored contract text, so no report column needs to be replaced. The append-only 0001 migration adds insert/update guards for known versions. SQLite startup records migrations in a local ledger and adopts legacy 0000 databases without recreating rows; application and migration finish before serving requests. D1 uses its hosting migration process. The catalog and SQL guard must both be extended in future migrations. This intentional duplication adds a storage boundary but requires a coordination test.

The tests create a real v0.1 SQLite file, insert an original report/fingerprint, open it with v0.2, check the complete row is unchanged, replay the old request, save inventory and reopen again. This supports a backward-compatibility claim for that observed scenario, not every future database state or provider failure.

## Hands-on exercises before an interview

1. Run both samples. Explain why orders gives 67% and inventory gives 50%; these are fixture outcomes, not model accuracy.
2. Put one SKU in two warehouses, then repeat the same pair. Explain the composite uniqueness rule.
3. Compare an omitted contract with explicit orders-v1 under one retry key. Then submit a valid inventory payload with that key and explain 409.
4. Inspect the legacy migration test. Explain why report and fingerprint rewrites would be dangerous.
5. Reopen an inventory report while Orders v1 is selected. Explain the difference between input selection and stored provenance.
6. Discuss the tradeoff of SQL triggers versus a contract table, and what a third contract would require.

No throughput, customer, employment or personal-authorship claims are implied. Deployment, Docker and public-access checks must be reported separately from Node/SQLite and local browser verification.
