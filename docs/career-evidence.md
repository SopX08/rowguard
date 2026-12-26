# Career relevance and evidence

RowGuard adds backend/data engineering work to a portfolio that already includes front-end planners and puzzle games.

The December 2026 official Amazon Canada Summer 2027 SDE internship listing calls out demonstrated project experience, database systems, version control and the software lifecycle from design through deployment and operations: https://www.amazon.jobs/en/jobs/10553947/software-development-engineer-intern-summer-2027-can . This is evidence of relevant skill areas, not a promise of eligibility, an interview or employment. Verify each posting when applying.

| Skill | Inspectable project evidence |
| --- | --- |
| Backend APIs | Request validation, explicit status codes, bounded bodies and replay semantics in `src/api.mjs` |
| SQL/data engineering | Schema constraints, aggregates, indexed cursor pagination and separate summary/report storage |
| Correctness | 53 local tests covering parser/API/SQLite behavior, backward-compatible contract versions and benchmark calculations/entry point |
| Delivery | Node local adapter, Worker/D1 build, CI workflow, container configuration and documented limits |
| Communication | Architecture decisions, reproducible examples and transparent AI disclosure |

## Accurate project summary

**RowGuard — AI-assisted data-quality portfolio prototype.** CSV contract validation, a JavaScript REST API, SQLite/D1 run history, idempotent submissions, a dashboard and 53 automated tests.

This summary describes the artifact. Do not turn it into a claim that Sophia personally designed, implemented or tested it without doing that work. After she reviews, runs and extends the project, resume bullets should describe her actual contribution and measured results. Avoid invented users, revenue, accuracy, performance gains or production usage.

## Useful next increments

Prioritize one substantial increment at a time, with eligible default-branch commits when safe: add a versioned second contract; instrument and measure a reproducible load test; add per-user authorization before any public multi-user service; implement retention; improve API contract documentation and error recovery. Do not create artificial daily changes or rush new hackathons instead of developing depth in this project.

## Measurement evidence

The synthetic [local benchmark](benchmarking.md) adds reproducible performance engineering: isolated databases, bounded concurrency, nearest-rank percentiles, raw error/latency samples, history correctness checks, environment/source provenance and explicit limits. Recorded numbers are observed local measurements; they are not evidence of production scale or Sophia’s personal measurement work.
