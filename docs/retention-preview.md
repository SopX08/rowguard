# Read-only local retention preview

The operator command answers: **which saved reports are older than this explicit UTC instant?** It lists candidates without deleting reports, changing their replay keys, applying migrations or scheduling retention. It works only on an explicitly named existing local SQLite file. There is no HTTP endpoint, default database, delete/apply switch or hosted D1 operation.

```sh
npm --silent run retention:preview -- \
  --database .data/rowguard.sqlite \
  --before 2026-12-28T00:00:00.000Z \
  --limit 20

# Save an offline human-readable report in a separate output file.
npm --silent run retention:preview -- \
  --database .data/rowguard.sqlite \
  --before 2026-12-28T00:00:00.000Z \
  --limit 20 --format html > .benchmarks/retention-preview.html
```

Use only a synthetic local workspace or a deliberately prepared consistent backup. The second example assumes `.benchmarks/` already exists; the command itself writes only stdout. The JSON default is machine-readable with `npm --silent`; errors go to stderr with a nonzero exit code. `--help` describes the accepted options.

## Policy semantics

- A candidate satisfies `created_at < cutoff`. A run exactly at the cutoff stays retained. No implicit local timezone, relative days, date-only cutoff or automatic clock-derived policy is accepted.
- Cutoffs and stored timestamps must be canonical UTC `YYYY-MM-DDTHH:mm:ss.sssZ`. Invalid calendar dates, offsets, absent milliseconds and malformed stored timestamps stop the preview. It does not guess, normalize or repair history.
- Counts cover all candidates. The sample is separately bounded to 1–100 rows (default 20), ordered by creation time and then sequence, with a clear truncation indicator. Contract totals and record counts come from stored metadata, not re-parsing CSV.
- One read transaction covers schema checks, counts, breakdown and sample. Its maximum sequence identifies the observed history, not a permanent reservation: later writes can change the next preview. The command does not produce an executable deletion plan.
- Run IDs, contract, time, sequence, record count and outcome are the only per-run output. Filenames, raw CSV, report payloads, request hashes and replay keys are excluded. Even metadata can be private; keep real reports private. The committed example contains only synthetic fixtures.

## Database safeguards and limitations

The tool uses Node's `DatabaseSync` with `readOnly: true` plus connection-local `query_only`. It never imports the writable/migrating adapter. It validates the explicit path before opening and does not create a missing database or directory. Legacy v0.1 tables can be inspected without adoption; known ordered migration prefixes are accepted, while empty/gapped/unknown ledgers stop the preview. This filename check is not a schema/content checksum. Future migration or contract additions require updating and testing this tool's known-version list.

A read transaction includes committed WAL records rather than silently ignoring them. SQLite may create or maintain WAL/shared-memory sidecars even for read-only access. Do not copy just a live main database file or force immutable mode to avoid the WAL. Prepare a consistent backup using SQLite-supported methods when isolation is needed. The command uses a one-second busy timeout, does full-history aggregate/validation scans, and is synchronous; a long read can delay checkpoint progress. No production-size performance or disk-reclamation claim is made.

The tests compare original application rows, fingerprints, schema, ledger and main database bytes. They do not establish byte-for-byte preservation of sidecars, power-loss behavior, filesystem corruption handling, permission hardening or hosted D1 semantics. The private deployment, existing migrations and CI safeguards are unchanged.

Official references: [Node SQLite read-only connection](https://github.com/nodejs/node/blob/v24.x/doc/api/sqlite.md), [SQLite WAL readers and read-only databases](https://www.sqlite.org/wal.html).

## Observed verification

The full suite passed **72 tests**, including 12 new retention cases: exclusive/equal/after cutoffs, mixed contracts and tie ordering, empty/no candidates, bounded samples, legacy/no-ledger behavior, malformed history, unknown ledgers, missing/foreign files, live WAL and snapshot consistency, output privacy/escaping, actual npm CLI statuses and real HTTP dashboard/history/replay after preview. Syntax, Worker build and artifact validation passed. Check the matching remote CI result for its revision.

The example fixture has five synthetic reports / 52 records: three candidates / 32 records, and two retained / 20 records at `2026-12-28T00:00:00.000Z`. A sample limit of two deliberately shows truncation. Separate CLI invocations generated the saved JSON and HTML, so generation timestamps differ; both observed the same fixture. Browser QA confirmed all five reports remained in history and reopened both a candidate and the equality-boundary inventory report after reload. Screenshots are actual cloud-browser captures.

[Observed synthetic JSON](examples/retention-preview-dec28.json) · [Offline HTML](examples/retention-preview-dec28.html)

![Actual CLI retention report rendered in the cloud browser](screenshots/retention-preview-dec28.jpg)

![Equality-boundary report reopened in the unchanged dashboard after preview](screenshots/dashboard-retained-dec28.jpg)

## Before any deletion feature

Removing a `runs` row also removes its idempotency key. A later retry could create a new result unless a separate, bounded tombstone/replay policy is designed. Retention also needs operator authorization, a recoverable backup, auditability and an explicit policy for report links and aggregate history. This milestone intentionally makes no decision to delete existing reports.

## Learning exercises

1. Run the retention tests and explain why `<` and `<=` differ at the cutoff. Add a synthetic boundary case yourself.
2. Explain why candidate count can exceed sample length, and why sorting needs a sequence tie-breaker.
3. Inspect the live-WAL snapshot test. Explain why ignoring the WAL or querying each count outside one transaction can mislead an operator.
4. Sketch a retry/tombstone policy before proposing deletion. Identify which metadata is necessary and how long it should remain.

ChatGPT/Codex implemented and tested this milestone on Sophia Xu's behalf. The artifact is portfolio evidence, not a claim that she personally authored, tested or operated it. Only describe work she actually studies, runs or extends as her personal contribution.
