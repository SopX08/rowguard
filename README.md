# RowGuard

A small data-quality service: validate an orders CSV against a versioned contract, investigate record-level issues, and keep a durable SQL audit history.

**Stack:** JavaScript (ES modules), Node.js 24, SQLite, a REST API, browser JavaScript, Cloudflare Workers/D1, GitHub Actions. No npm dependencies, model API keys or customer data are required.

[Source repository](https://github.com/SopX08/rowguard) · [Owner-private working demo](https://rowguard-sopx08.nimbleskink69.chatgpt.site)

## Screenshots and next increment

The second-contract milestone is complete in [project issue #1](https://github.com/SopX08/rowguard/issues/1). These authentic v0.2 cloud-browser screenshots use synthetic fixtures:

![Inventory sample with four explicit rule failures](docs/screenshots/inventory-v02.jpg)

![Persisted inventory report reopened while Orders v1 is selected](docs/screenshots/history-v02.jpg)

[Versioning implementation](https://github.com/SopX08/rowguard/commit/782deabff9113430cc4f249838629f606ae09ae5) · [42-test CI run](https://github.com/SopX08/rowguard/actions/runs/51796950870)

The screenshots document local Node/SQLite browser verification. The private Site deployment reports success; its v0.2 hosted runtime/D1 behavior could not be verified because the cloud browser requires ChatGPT sign-in.

## What works

- Strict, bounded CSV parsing: UTF-8/BOM, quoted commas, escaped quotes, CRLF and multiline fields.
- Explicit server-defined contracts: `orders-v1` keeps its original rules; `inventory-v1` checks SKU/warehouse uniqueness, whole-number stock counts, allowed warehouses and calendar dates. No arbitrary executable rules.
- Server-side validation with explicit record/rule messages; an individual record with multiple issues counts once in the quality score.
- SQL-backed run summaries and JSON reports, cursor-paginated history and aggregate workspace counts.
- Idempotency keys with request fingerprints: safe replay returns the same saved result; conflicting reuse returns HTTP 409. A unique SQL constraint also protects concurrent retries.
- A responsive dashboard with a contract selector, file/pasted-CSV input, rule filtering, report downloads, per-run contract versions and scores calculated from actual saved runs.
- Separate Node/SQLite and Worker/D1 runtime adapters sharing the same rule engine and API logic.

This is a portfolio-scale contract checker, not a production ingestion platform, statistical drift detector or guarantee that data is correct. It does not send valid orders to another system.

## Run locally

Use Node.js 24 or later (the built-in `node:sqlite` module is required):

```sh
npm start
# http://127.0.0.1:4173
```

The local database is `.data/rowguard.sqlite`, ignored by Git. Set `DATA_FILE` to another path and `PORT` to another port if needed. The local server binds to loopback by default. Keep that default unless you deliberately put it behind appropriate access controls.

```sh
npm run check
npm test
npm run build
npm run validate
```

The test suite has **98 passing tests**, including 17 contract-selection/legacy-upgrade, 11 benchmark, 7 migration-failure and 12 retention-preview and 13 request-ingestion and 8 observability and 5 history-filter regressions, covering the CSV contract and parser, real SQLite integration, replay/conflict/concurrent-write behavior, pagination, malformed/oversized requests, cross-origin writes, SQL parameter binding and persistence across database reopening. These are observed local results, not invented usage metrics. The initial [v0.1 CI run](https://github.com/SopX08/rowguard/actions/runs/51670499576) passed 25 tests. The [current CI workflow](https://github.com/SopX08/rowguard/actions) runs syntax, all tests, build and artifact checks for each revision; check its matching commit result. Browser verification also covered sample and valid uploads, saved history after reload, reopening reports, rule filtering, JSON download and malformed CSV rejection.

### Container option

```sh
docker build -t rowguard .
docker run --rm -p 127.0.0.1:4173:4173 -v rowguard-data:/data rowguard
```

The Docker configuration is supplied for reproducibility. A Docker build/run has not been verified in this workspace.

## Try the API

```sh
curl http://127.0.0.1:4173/api/runs \
  -H 'Content-Type: application/json' \
  --data '{"filename":"orders.csv","idempotencyKey":"example-001","csv":"order_id,ordered_at,amount,status\nA1,2026-12-01,19.95,paid"}'
```

| Method | Endpoint | Behavior |
| --- | --- | --- |
| GET | `/api/health` | Liveness and contract version |
| GET | `/api/contracts` | Explicit catalog with field rules and default contract |
| GET | `/api/contract?version=inventory-v1` | Selected contract and sample; omitting version preserves orders-v1 |
| POST | `/api/runs` | Validate and atomically save a report; 201 new, 200 replay, 409 conflicting key |
| GET | `/api/runs?limit=20&before=123` | Summary history (optional contract/outcome filters), cursor and global SQL aggregates |
| GET | `/api/runs/:id` | Full saved report or 404 |

POST accepts `application/json`, optionally with one `charset=utf-8` parameter (case-insensitive, optionally double-quoted). Other media types or parameters return 415. A 10-second total body-read deadline returns 408; retry an uncertain request with its original idempotency key. Malformed UTF-8/JSON or body-read failure returns 400. See [request-ingestion verification and limits](docs/request-ingestion.md).

POST fields: `csv`, `filename`, optional `contract` (`orders-v1` by default, or `inventory-v1`), `idempotencyKey` (8–80 letters/digits/underscores/hyphens). A key applies to the exact CSV, filename and resolved contract version. Omitted and explicit `orders-v1` produce the same fingerprint, including for v0.1 stored retries. A valid payload for another contract with an existing key returns 409. Unknown contracts are rejected before writes. Different keys intentionally create separate inspections. Reuse the same key on a failed request whose write outcome is uncertain.

Limits: 1,000 data records, 120,000 UTF-8 CSV bytes, 4,096 characters per field and 160,000 bytes per JSON request. Column order may vary; header names are case/whitespace-normalized and must match the selected contract exactly. Orders headers: `order_id, ordered_at, amount, status`. Inventory headers: `sku, warehouse, quantity, updated_at`. Allowed statuses are case-sensitive. Amounts are plain non-negative decimals up to 1,000,000 with at most two decimals. Each upload is an independent snapshot: order IDs are not compared across uploads.

Record numbers count the header as record 1 and quoted multiline content as one logical record. Score is the percentage of records without any issues, rounded to the nearest integer. The orders sample has 12 records, four flagged records and a score of 67%. The inventory sample has eight records, four flagged records and a score of 50%. These are synthetic fixture results, not measured production accuracy.

Inventory quantities are whole numbers from 0 to 1,000,000 (zero stock is valid). Warehouses are `north`, `south`, `east`, `west`, case-sensitive. A SKU may appear in different warehouses; duplicate SKU/warehouse pairs are flagged. `updated_at` must be a real YYYY-MM-DD date. Use `fixtures/sample-inventory.csv` or choose Inventory v1 then Run sample dataset.

## Deployment and privacy

`npm run build` embeds the UI and shared server modules into `dist/server/index.js` and copies the Sites manifest and schema migrations. Sites provisions the `DB` D1 binding and applies migrations before deploying. Local SQLite and hosted D1 are separate databases. No tables are created in request handlers. Local startup applies ordered SQL migrations transactionally using `_rowguard_migrations`. Original v0.1 databases are adopted without recreating runs. `0001_contract_guard.sql` adds insert/update triggers for the two registered contracts; it does not rewrite reports or fingerprints. Future contract additions require another append-only migration alongside the application catalog. Never edit an applied migration.

The deployed Worker/D1 demo was verified in the browser: the sample report saved correctly and remained in history after reload. The hosted demo is owner-private by default. That sign-in boundary is provided by the hosting platform; the app does not implement independent multi-user authentication or per-user authorization. Do not expose the raw API publicly as a production service. A production version needs tenant isolation, authentication, rate limits, retention controls, monitoring and a reviewed migration process.

CSV input is processed in memory. Saved reports retain the filename, record numbers, rule messages, counts, timestamps and request fingerprint; they do not retain raw field values or the original CSV. Do not upload personal or confidential data to this demo. Reports are not source-data backups. History currently has no deletion/retention workflow. Never commit database files or credentials.

## Architecture and interview preparation

See [architecture and tradeoffs](docs/architecture.md), [hands-on interview walkthrough](docs/interview-walkthrough.md) and [career evidence](docs/career-evidence.md). Read and run the project before presenting it. The repository demonstrates inspectable engineering work; it does not imply employment, customer adoption, production scale or personal work that did not happen.

## AI and authorship disclosure

OpenAI ChatGPT/Codex generated the implementation, UI, documentation and tests and performed verification on Sophia Xu's behalf in December 2026. Sophia requested the project and its career direction. This does **not** claim that she personally wrote or tested the code. Any resume/interview account should accurately describe AI assistance and only claim design, implementation, testing or maintenance work she actually performs. The examples are synthetic; no third-party project or customer dataset was reused.

## v0.2 verification and interview notes

The December 25 cloud run verified both samples through the dashboard, inventory schema mismatch feedback without a new history row, a corrected two-record inventory upload, integer-rule filtering, JSON download, mixed-contract history after reload and reopening an inventory report while Orders v1 was selected. Node tests also upgraded a synthetic v0.1 disk database without changing its original row or stored fingerprint. Hosted D1 migration/release verification is separate from these local results.

See [the versioning walkthrough](docs/contract-versioning.md). Implementation, migration, tests and browser verification were performed by ChatGPT/Codex on Sophia's behalf.

## Reproducible local benchmark

Run `npm run bench` to exercise the real local HTTP/SQLite entry point against fresh isolated databases under `.benchmarks/tmp/`. It produces a self-contained HTML report and raw JSON with per-request latency, errors, source/environment provenance and SQL-backed correctness checks. It never targets the private Site or an external URL.

The [December 26 observed run](benchmarks/results/2026-12-26/README.md) has 36 trials, three repetitions per case, 10/100/1,000-row synthetic datasets, concurrency 1/4 and 432 measured requests with zero observed errors. Temporary database files use the project filesystem, not the memory-backed `/tmp` used by the retained preliminary snapshots. These are short shared-cloud loopback measurements, not production capacity, hosted D1 performance, a regression threshold or an optimization claim.

See [methodology, caveats and interview exercises](docs/benchmarking.md), [raw final samples](benchmarks/results/2026-12-26/report.json) and the [HTML evidence report](benchmarks/results/2026-12-26/index.html). The benchmark code, tests and measurements were produced by ChatGPT/Codex on Sophia’s behalf.

## Migration safety

Local startup now refuses incomplete/newer migration ledgers and identifies failed migrations without returning a partial adapter. Synthetic rollback and real-server restart tests preserve legacy reports and idempotency fingerprints. See [migration safety, recovery and learning exercises](docs/migration-safety.md). No applied SQL migration or private deployment was changed.

## Read-only retention preview

`npm run retention:preview -- --database EXISTING.sqlite --before 2026-12-28T00:00:00.000Z` reports candidate counts and a bounded sample from an explicit local database. It never deletes reports or applies migrations. JSON and offline HTML output use one read snapshot, strict UTC cutoff semantics and metadata-only samples. See [usage, verification, limitations and learning exercises](docs/retention-preview.md). No retention endpoint or automatic policy is enabled.

## API request references

API responses carry a fresh `x-request-id`, and failed dashboard requests show that reference. The local server/generated Worker emits a fixed structured completion record with route category, status and response-construction duration, excluding raw datasets and request secrets. See [how to correlate a response, limits and learning exercises](docs/request-observability.md). This is best-effort application diagnostics; the owner-private deployment remains unchanged.

## Filtered run history

Use the history contract/result controls or `GET /api/runs?contract=inventory-v1&outcome=blocked` to investigate matching saved runs. Cursor pagination happens after filtering; workspace totals stay global. See [history filters and learning exercises](docs/history-filters.md).

## Executable API contract

The [OpenAPI 3.1 JSON description](docs/openapi.json) documents existing endpoints, request references, replay semantics and history filters. It is a repository artifact, not a new hosted route. Run `npm run contract:examples` to exercise 38 real local HTTP scenarios in a fresh temporary synthetic database. Development-only established schema validation also runs in CI; the application still has no runtime dependencies. See [setup, examples, evidence and learning exercises](docs/api-contract.md).

## Predictable saved-report navigation

Saved-report selection now uses cancellation plus a generation guard so an older response/error cannot replace a newer selection or new validation result. Loading is explicit and downloads stay disabled until the latest selection settles. See [regression tests, local browser evidence, limitations and learning exercise](docs/report-selection.md). The private deployment remains unchanged.
