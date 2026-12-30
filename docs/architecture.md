# Architecture and tradeoffs

```mermaid
flowchart LR
  B[Browser: CSV or synthetic sample] -->|bounded JSON POST + idempotency key| A[REST handler]
  A --> P[Pure CSV parser and versioned contract]
  P --> R[Report: counts and rule messages]
  A -->|parameterized single INSERT| S[(SQLite locally / D1 hosted)]
  S -->|cursor history and aggregates| B
```

## Boundaries

`src/quality.mjs` has no database or browser dependencies. It parses the file and reports record-level contract failures deterministically. `src/body.mjs` handles strict JSON media types, bounded UTF-8 reads and the body deadline. `src/api.mjs` handles errors, same-origin writes and idempotency. `src/store.mjs` owns SQL. `src/sqlite.mjs` implements the D1-style statement surface using actual local SQLite. `src/observe.mjs` correlates adapter API responses with bounded, metadata-only completion logs; `src/server.mjs` adapts Node HTTP requests; `scripts/build.mjs` creates a single Worker module from the shared source and embeds the UI.

The explicit contract is intentionally narrow. The catalog now contains orders-v1 and inventory-v1. API requests select only these explicit versions; omission still means orders-v1. Metadata and field rules are served to the dashboard. Future schemas need versioned, validated definitions and tests rather than arbitrary SQL or executable rules.

## Atomicity and retry semantics

The server validates before persisting. A report and all summary columns are stored in one SQL INSERT; malformed CSV creates no history row. The database enforces unique run IDs and idempotency keys. The request fingerprint uses the platform SHA-256 implementation over CSV, filename and contract version. It is an idempotency comparison, not encryption, user authentication or anonymization.

On a matching retry, the API returns the existing report. A different payload with the same key returns 409. If two requests race, the unique constraint selects one insertion; the loser reads and compares the winning row. The test suite sends eight same-key requests concurrently against real SQLite and verifies one row and one run ID. Hosted D1 integration needs its own deployment check; local SQLite tests do not establish every provider behavior.

## Storage choices

SQL columns support aggregate counts and indexed history ordering. Full issues are stored as a bounded JSON report because v1 only fetches issues for one run; row-by-row issue tables would add transaction and query complexity without a current search use case. A future cross-run rule analytics feature may justify normalizing issues.

History queries select summary columns rather than report JSON. Pagination uses monotonically increasing sequence IDs rather than offsets, so new runs do not shift older pages. Large production histories would need retention and materialized aggregates; COUNT/SUM currently scan the run table.

## Known limits

- No external pipeline, queue, downstream ingestion, anomaly model or predictive accuracy claim.
- No tenant boundary inside the app. The hosted demo relies on owner-private platform access; local development binds loopback. Same-origin checks do not replace authentication.
- A separate read-only local retention preview is available; no deletion, automatic retention or operator monitoring yet. No production availability or throughput claim.
- Two append-only SQL migrations exist. The second adds contract insert/update guards; local startup adopts the original schema and records ordered migrations transactionally. Failed local startup rolls back all pending migrations and ledger entries; unknown or gapped ledgers fail closed. See [migration recovery](migration-safety.md) for tested limits. Future contract catalog additions must also update the SQL guard through a new migration. Never edit an applied migration.
- SQLite uses WAL and a bounded busy timeout locally; a production service must plan contention, quotas and concurrency for its actual storage provider.
- Node SQLite and D1 use separate databases. The adapter shares query semantics but must not be mistaken for a full D1 emulator.
