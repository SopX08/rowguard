# Reproducible local HTTP/SQLite benchmarking

This tooling, measurement run and verification were implemented by ChatGPT/Codex on Sophia Xu’s behalf. They describe a portfolio artifact, not Sophia’s personal implementation or testing. No production capacity, customer adoption or scalability claim is implied.

## Run the actual entry point

Requires Node.js 24+ and npm, with no additional packages:

```sh
npm run bench
# .benchmarks/latest/index.html and report.json
```

Open the generated HTML file in a browser. Its raw-JSON link opens the accompanying report for inspection or saving. For the recorded matrix:

```sh
npm run bench -- --rows 10,100,1000 --concurrency 1,4 \
  --contracts orders-v1,inventory-v1 --repetitions 3 \
  --requests 12 --warmups 2 --seed 20261226 \
  --out .benchmarks/my-run
```

Output goes to a generated-results directory; do not target application source files. Local scratch output is ignored by Git. Curated observed runs are retained under `benchmarks/results/`.

There is no external target URL option. The tool spawns the real `src/server.mjs` on an ephemeral loopback port, overrides DATA_FILE with a fresh temporary SQLite database beneath the project’s ignored `.benchmarks/tmp/` directory, and shuts down the child and removes its database in `finally`. It does not use a caller’s configured database, the private Site, D1 or a remote service. The CLI regression test invokes `npm run bench` with a sentinel DATA_FILE and verifies that it is unchanged. Only fixed, valid synthetic fixtures are sent.

## Workload and measurement definitions

The default matrix has two contracts, three record counts, two concurrency levels and three repetitions: 36 trials, 432 measured requests and 180 warmup requests. Each trial starts a new server and database. Concurrency means a bounded number of in-flight requests in a closed-loop worker pool, not a fixed arrival rate. Two warmup rounds issue concurrency × 2 requests; warmup measurements are excluded.

Every measured POST has a new idempotency key, so this exercises validation plus report creation, not the replay cache. CSV generation and JSON serialization happen before the timed measured batch. Dataset bytes and SHA-256 digests identify the exact synthetic fixture.

Per-request latency uses the client’s monotonic clock immediately before fetch through response-body consumption, JSON decoding and basic semantic checks. Latencies include all measured attempts, including failures. p50/p95 use nearest rank over the pooled per-request samples across repetitions; they are not averages of per-trial percentiles. Throughput is successful measured requests divided by the sum of measured batch wall seconds. Startup, migrations, fixture generation, warmups and final history verification are excluded from that denominator. The total command duration is longer than the timed batches.

A response must be HTTP 201, have the correct contract and record count, contain no issues, score 100, be a new result and have a run ID. The harness separately checks unique IDs and SQL-backed history totals/record counts/passed counts after every trial. HTTP, invalid-JSON, semantic, timeout and network failures are recorded; a failed verification produces a nonzero exit status. A startup or warmup failure aborts rather than manufacturing a complete successful report. Correctness checks are part of the evidence, not proof of crash/power-loss durability.

## Recorded environment and provenance

The raw report includes timestamps, Node and SQLite versions, OS/kernel/architecture, CPU model and logical/available CPU counts, host-reported memory and readable container limits. Missing cgroup limits are recorded as null, meaning unavailable rather than unlimited. The database filesystem’s type is recorded as a numeric hexadecimal identifier. Trial databases use the same project filesystem as the default local app data, rather than silently using an OS temporary directory that may be memory-backed. Physical storage characteristics, caching and power-loss durability are not characterized. A processor model name containing a core count does not establish dedicated cores or a CPU allocation guarantee.

The report records the checked-out parent commit and whether the working tree was dirty at measurement time. Runtime and benchmark-tool content digests distinguish exact code. Measurement occurs before the publication commit, so the report does not falsely claim it was produced from that later SHA. The application runtime is unchanged from RowGuard v0.2; this milestone adds development tooling and evidence.

`benchmarks/results/2026-12-26/report.json` and `index.html` are the final observed run. `preliminary-report.json` retains the first raw run, before adding SQLite/filesystem provenance and the HTML download attribute; `provenance-refinement-report.json` retains the second run that revealed memory-backed `/tmp` (Linux TMPFS_MAGIC 0x01021994, confirmed against the local Linux header). The tool was corrected to use fresh directories on the project filesystem. `pre-link-refinement-report.json` retains that first project-filesystem run. Browser QA then found that the automated browser did not produce a download event for the HTML download link, so the UI was changed to an ordinary Open raw JSON link and the final matrix was rerun against the exact final tool files. The earlier tmpfs runs are not comparable disk-backed baselines. Values were not selected by speed, merged across tool revisions or presented as an optimization improvement.

## Limits and interpretation

- Shared cloud container, loopback HTTP, no TLS and no isolated-hardware guarantee. Client and server compete for the same resources.
- Node/SQLite only. These results do not measure Worker/D1, platform sign-in, a public network or browser rendering.
- Short batches, valid data only. No sustained-load, error-heavy dataset, disk-full, crash, saturation or recovery-under-load experiment.
- Fresh database files but OS/cache state is not flushed; trial order is fixed. Warmup does not remove all variability.
- Each aggregated case has only 36 measured attempts. p95 and throughput can vary noticeably; results do not establish confidence intervals or a performance regression threshold.
- A smaller input is not guaranteed to be faster in this noisy short run. Do not rank contracts or infer an optimization gain from these tables.

Browser QA verified the final report table against the recorded case values and opened the raw JSON link, confirming its final timestamp, 36 trials, 432 measured attempts and passing verification status.

The CI suite verifies math, bounded inputs, worker concurrency, HTTP/response/timeout failures, escaping and the actual CLI with disposable databases. CI does not enforce latency/throughput thresholds on shared runners.

## Interview exercises

1. Recompute one pooled p95 from the raw samples using nearest rank. Explain why averaging trial p95 values gives a different answer.
2. Recompute successful throughput from successes and summed trial durations. Explain why startup and warmup are excluded and why this is not a maximum capacity claim.
3. Compare concurrency 1 and 4 without assuming that four times the concurrency gives four times the throughput. Identify client/event-loop/SQLite/shared-CPU effects that a larger experiment would need to isolate.
4. Explain why fresh databases, unique request keys and history verification matter. Identify the unmeasured replay path and durability cases.
5. Repeat the command on another machine and report its environment and limitations alongside the measurements. Do not describe numbers from another machine as a production result.

Artifact summary: a reproducible synthetic benchmark harness with isolated local databases, raw per-request latency/error data, correctness checks and a shareable HTML evidence report. Claim personal implementation, measurement or maintenance only for work you actually perform.
