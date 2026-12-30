# Correlating API responses without logging datasets

A client can receive an HTTP error without knowing which server attempt produced it. RowGuard now adds a fresh `x-request-id` to each API response and writes a matching structured completion record. The dashboard displays a valid response reference on API errors so a developer can find the corresponding log line.

## One attempt, one reference

`src/observe.mjs` wraps API execution in the Node adapter and generated Worker. IDs are locally generated UUIDs; inbound request IDs are ignored and a handler cannot replace the response header. Even two retries returning the same saved report receive different request IDs. This reference identifies an **attempt**, while the idempotency key identifies the submitted content/retry sequence and the report ID identifies the stored result. No SQL columns, saved reports or replay rules are changed.

Each completion record has exactly these fields:

| Field | Meaning |
| --- | --- |
| `event` | Fixed `api.request` |
| `requestId` | Locally generated response reference |
| `recordedAt` | UTC wall time when the response object is ready |
| `method` | A fixed standard-method allowlist, otherwise `OTHER` |
| `route` | A fixed route category; report paths become `/api/runs/:id`, unknown paths `/api/*` |
| `status` | Final application response status |
| `durationMs` | Monotonic time until response construction, rounded to 0.001 ms; null if the trusted clock is unavailable or goes backwards |

No raw URL, query values, host, IP, cookies, authorization headers, filename, CSV, report payload, replay key, caller ID, run ID or exception contents enter these records. The wrapper has a fixed field list rather than serializing requests or errors. Recognized routes are categorized independently of query parameters. The dashboard uses text content and only appends UUID-shaped references.

Controlled validation failures retain their existing JSON/status. Unexpected handler failures become a generic correlated 500 response. The previous uncorrelated exception-name console output was removed; actual adapters now emit the completion record instead. Log-sink exceptions, including a rejected asynchronous sink, do not change the computed API response. This is best-effort diagnostics, not a durable audit log or guaranteed log delivery.

## Scope and measured limits

Only API requests routed through the application adapters are observed. Static assets, failures before the API wrapper, deployment proxies, client disconnects after a response is constructed and delivered-byte counts are outside this record. Duration includes handler work up to response-object construction; it does **not** establish socket delivery time, browser rendering, an SLA or production performance. Logging adds work, so historical benchmark observations are not relabeled as current performance. The benchmark source digest includes the new module for future runs.

Logs go to the process/provider console. No external telemetry, account, token, cost or data export is added. They still reveal timing, route usage and status; keep operator logs private, choose a real retention/access policy before production, and do not treat this feature as authentication, tenant isolation or security monitoring.

The private hosted demo was not redeployed or made public. Local generated Worker execution uses the SQLite adapter and does not prove hosted D1/provider logging behavior. Existing ingress deadlines, SQL migration safeguards and retention preview remain covered by the full test suite. No data is deleted.

## Verification

Eight new tests cover fixed route categories, response/log ID correlation and preserved bodies/headers, sensitive marker exclusion, concurrent uniqueness/inbound-ID rejection, handled and thrown errors, failed clocks/sinks, real HTTP creation/replay/conflict/validation/media/404 paths and an isolated generated Worker build with replay. The full local suite passed **93 tests**, plus syntax/build/artifact checks; verify the corresponding remote CI run for the published revision.

Worker build tests use an isolated copied source tree so concurrent test files cannot race over the same generated artifact. The temporary copies and all SQL fixtures use synthetic data. No production database or external telemetry service is used.

Browser QA submitted a wrong-header synthetic CSV, observed the displayed UUID reference with zero saved reports, corrected the data, and verified exactly one saved report after reload. The real HTTP test separately verifies response/header/log matching.

![Actual synthetic CSV error with a request reference](screenshots/request-reference-dec30.jpg)

## Plain-language learning exercise

1. Submit an invalid synthetic CSV in the dashboard and copy the displayed reference. Find the JSON log entry whose `requestId` matches; explain the route and status.
2. Correct the CSV, submit it, and retry using the same replay key through the API. Explain why the two request IDs differ while the saved report ID stays the same.
3. Look at the marker-exclusion test. Explain why removing only an authorization header would not be enough if a logger still copied raw URLs or errors.
4. Identify what a completion duration cannot tell you about network delivery and what additional measurements a real operations team would need.

ChatGPT/Codex implemented and tested this work on Sophia Xu's behalf. It supplies concrete backend/operations learning material, not a claim that she personally wrote, tested or operated it. Resume or interview descriptions should reflect only personal work she actually performs and disclose AI assistance accurately.
