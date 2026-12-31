# Career relevance and evidence

RowGuard adds backend/data engineering work to a portfolio that already includes front-end planners and puzzle games.

The December 2026 official Amazon Canada Summer 2027 SDE internship listing calls out demonstrated project experience, database systems, version control and the software lifecycle from design through deployment and operations: https://www.amazon.jobs/en/jobs/10553947/software-development-engineer-intern-summer-2027-can . This is evidence of relevant skill areas, not a promise of eligibility, an interview or employment. Verify each posting when applying.

| Skill | Inspectable project evidence |
| --- | --- |
| Backend APIs | Request validation, explicit status codes, bounded bodies and replay semantics in `src/api.mjs` |
| SQL/data engineering | Schema constraints, aggregates, indexed cursor pagination and separate summary/report storage |
| Correctness | 98 local tests covering parser/API/SQLite behavior, backward-compatible contract versions and benchmark calculations/entry point |
| Delivery | Node local adapter, Worker/D1 build, CI workflow, container configuration and documented limits |
| Communication | Architecture decisions, reproducible examples and transparent AI disclosure |

## Accurate project summary

**RowGuard — AI-assisted data-quality portfolio prototype.** CSV contract validation, a JavaScript REST API, SQLite/D1 run history, idempotent submissions, a dashboard and 98 automated tests.

This summary describes the artifact. Do not turn it into a claim that Sophia personally designed, implemented or tested it without doing that work. After she reviews, runs and extends the project, resume bullets should describe her actual contribution and measured results. Avoid invented users, revenue, accuracy, performance gains or production usage.

## Useful next increments

Prioritize one substantial increment at a time, with eligible default-branch commits when safe: The second contract, synthetic benchmark, migration recovery tests and read-only retention preview are complete. Next: add per-user authorization before any public multi-user service; design replay-safe retention before any deletion; improve API contract documentation and error recovery. Do not create artificial daily changes or rush new hackathons instead of developing depth in this project.

## Measurement evidence

The synthetic [local benchmark](benchmarking.md) adds reproducible performance engineering: isolated databases, bounded concurrency, nearest-rank percentiles, raw error/latency samples, history correctness checks, environment/source provenance and explicit limits. Recorded numbers are observed local measurements; they are not evidence of production scale or Sophia’s personal measurement work.

## Retention-policy evidence

The [read-only retention preview](retention-preview.md) demonstrates explicit date semantics, SQL snapshots, bounded metadata output and retry-policy tradeoffs. Twelve new tests exercise real CLI and HTTP behavior. It does not delete reports, estimate storage savings or establish production operational experience.

## Request-ingestion correctness

The [JSON ingress guard](request-ingestion.md) closes a reproduced media-type gap and adds body-read deadlines, cancellation handling and real HTTP/Worker regressions. It demonstrates why socket-level tests complement isolated stream tests. Hosted behavior and production abuse resistance remain unverified.

## Operational debugging evidence

[Request references and completion logs](request-observability.md) add an inspectable backend debugging workflow: correlate one attempt without copying payloads, preserve replay semantics, and explain what timing/log-delivery evidence does not prove. Eight new synthetic and real-entry-point tests verify the behavior; no production operations or personal implementation claim is implied.
