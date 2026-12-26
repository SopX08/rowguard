# Observed local run — December 26, 2026

Final run: 2026-12-26T14:14:44.490Z to 2026-12-26T14:15:00.635Z.

Node v24.24.0, SQLite 3.54.1, linux/x64. Project filesystem type 0xef53; physical backing is not verified. Shared cloud CPU, no allocation guarantee.

36 fresh-database trials; 432 measured requests; 180 warmups excluded. Three repetitions per case, 12 measured requests per repetition. All 432 measured requests returned correct new results and all history/ID checks passed. This is 0 observed errors in this short synthetic run, not a reliability guarantee.

| Contract | CSV rows | CSV bytes | Concurrency | p50 ms | p95 ms | Success req/s | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| orders-v1 | 10 | 384 | 1 | 7.40 | 24.62 | 97.38 | 0 |
| orders-v1 | 10 | 384 | 4 | 19.57 | 123.86 | 117.25 | 0 |
| orders-v1 | 100 | 3624 | 1 | 8.82 | 22.04 | 94.36 | 0 |
| orders-v1 | 100 | 3624 | 4 | 23.19 | 36.17 | 161.39 | 0 |
| orders-v1 | 1000 | 37407 | 1 | 17.80 | 38.62 | 48.17 | 0 |
| orders-v1 | 1000 | 37407 | 4 | 48.57 | 83.73 | 65.06 | 0 |
| inventory-v1 | 10 | 400 | 1 | 9.20 | 21.12 | 97.71 | 0 |
| inventory-v1 | 10 | 400 | 4 | 23.97 | 107.65 | 113.57 | 0 |
| inventory-v1 | 100 | 3774 | 1 | 9.60 | 18.93 | 96.47 | 0 |
| inventory-v1 | 100 | 3774 | 4 | 35.81 | 62.91 | 93.82 | 0 |
| inventory-v1 | 1000 | 38424 | 1 | 11.73 | 24.60 | 74.13 | 0 |
| inventory-v1 | 1000 | 38424 | 4 | 36.40 | 63.12 | 94.46 | 0 |

Latency percentiles pool raw per-request attempts using nearest rank. Successful throughput divides successes by summed measured trial wall time. Startup, warmup and verification calls are excluded.

Earlier tmpfs snapshots and the project-filesystem run before the raw-link refinement are retained as preliminary development evidence. Only report.json is used for the final aggregates above. The storage setups and tool revisions are not merged or presented as an optimization comparison.

Read [the method and learning notes](../../../docs/benchmarking.md). Open index.html locally for the report; report.json contains all per-request latencies, statuses and trial checks. The application runtime and private Site audience were not changed.

AI implementation and assistant-run measurements are disclosed. No personal authorship, usage or production capacity claim is made.

## Authentic browser screenshots

![Final report overview](benchmark-overview.jpg)

![Final latency, throughput and error table](benchmark-table.jpg)
