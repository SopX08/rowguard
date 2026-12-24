# RowGuard

A small data-quality service: validate an orders CSV against a versioned contract, investigate record-level issues, and keep a durable SQL audit history.

**Stack:** JavaScript (ES modules), Node.js 24, SQLite, a REST API, browser JavaScript, Cloudflare Workers/D1, GitHub Actions. No npm dependencies, model API keys or customer data are required.

[Source repository](https://github.com/SopX08/rowguard) · [Owner-private working demo](https://rowguard-sopx08.nimbleskink69.chatgpt.site)

## Screenshots and next increment

Authentic dashboard and architecture screenshots, verification notes and the next contract milestone are in [project issue #1](https://github.com/SopX08/rowguard/issues/1).

## What works

- Strict, bounded CSV parsing: UTF-8/BOM, quoted commas, escaped quotes, CRLF and multiline fields.
- `orders-v1`: required fields, identifier format, within-upload uniqueness, real calendar dates, constrained decimal amounts and allowed statuses.
- Server-side validation with explicit record/rule messages; an individual record with multiple issues counts once in the quality score.
- SQL-backed run summaries and JSON reports, cursor-paginated history and aggregate workspace counts.
- Idempotency keys with request fingerprints: safe replay returns the same saved result; conflicting reuse returns HTTP 409. A unique SQL constraint also protects concurrent retries.
- A responsive dashboard, file/pasted-CSV input, rule filtering, report downloads and recent quality scores calculated from actual saved runs.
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

The test suite has **25 passing tests**, covering the CSV contract and parser, real SQLite integration, replay/conflict/concurrent-write behavior, pagination, malformed/oversized requests, cross-origin writes, SQL parameter binding and persistence across database reopening. These are observed local results, not invented usage metrics. [GitHub Actions run #1](https://github.com/SopX08/rowguard/actions/runs/51670499576) passed the same checks on implementation commit `33df252`. Browser verification also covered sample and valid uploads, saved history after reload, reopening reports, rule filtering, JSON download and malformed CSV rejection.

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
| GET | `/api/contract` | Limits and synthetic sample CSV |
| POST | `/api/runs` | Validate and atomically save a report; 201 new, 200 replay, 409 conflicting key |
| GET | `/api/runs?limit=20&before=123` | Summary history, cursor and SQL aggregate counts |
| GET | `/api/runs/:id` | Full saved report or 404 |

POST fields: `csv`, `filename`, `idempotencyKey` (8–80 letters/digits/underscores/hyphens). A key applies to the exact CSV, filename and contract version. Different keys intentionally create separate inspections. Reuse the same key on a failed request whose write outcome is uncertain.

Limits: 1,000 data records, 120,000 UTF-8 CSV bytes, 4,096 characters per field and 160,000 bytes per JSON request. Column order may vary; header names are case/whitespace-normalized and must contain exactly `order_id, ordered_at, amount, status`. Allowed statuses are case-sensitive. Amounts are plain non-negative decimals up to 1,000,000 with at most two decimals. Each upload is an independent snapshot: order IDs are not compared across uploads.

Record numbers count the header as record 1 and quoted multiline content as one logical record. Score is the percentage of records without any issues, rounded to the nearest integer. The sample has 12 records, four flagged records and a score of 67%.

## Deployment and privacy

`npm run build` embeds the UI and shared server modules into `dist/server/index.js` and copies the Sites manifest and schema migrations. Sites provisions the `DB` D1 binding and applies migrations before deploying. Local SQLite and hosted D1 are separate databases. No tables are created in request handlers.

The deployed Worker/D1 demo was verified in the browser: the sample report saved correctly and remained in history after reload. The hosted demo is owner-private by default. That sign-in boundary is provided by the hosting platform; the app does not implement independent multi-user authentication or per-user authorization. Do not expose the raw API publicly as a production service. A production version needs tenant isolation, authentication, rate limits, retention controls, monitoring and a reviewed migration process.

CSV input is processed in memory. Saved reports retain the filename, record numbers, rule messages, counts, timestamps and request fingerprint; they do not retain raw field values or the original CSV. Do not upload personal or confidential data to this demo. Reports are not source-data backups. History currently has no deletion/retention workflow. Never commit database files or credentials.

## Architecture and interview preparation

See [architecture and tradeoffs](docs/architecture.md), [hands-on interview walkthrough](docs/interview-walkthrough.md) and [career evidence](docs/career-evidence.md). Read and run the project before presenting it. The repository demonstrates inspectable engineering work; it does not imply employment, customer adoption, production scale or personal work that did not happen.

## AI and authorship disclosure

OpenAI ChatGPT/Codex generated the implementation, UI, documentation and tests and performed verification on Sophia Xu's behalf in December 2026. Sophia requested the project and its career direction. This does **not** claim that she personally wrote or tested the code. Any resume/interview account should accurately describe AI assistance and only claim design, implementation, testing or maintenance work she actually performs. The examples are synthetic; no third-party project or customer dataset was reused.
