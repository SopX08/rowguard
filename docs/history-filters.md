# Inspect one slice of saved history

RowGuard now supports server-side history filtering by contract and outcome. With a growing audit history, an operator should be able to locate blocked inventory reports without downloading unrelated order reports. This is a read-only investigation feature, not retention or access control.

## Interface

- `GET /api/runs?contract=inventory-v1&outcome=blocked&limit=20` returns matching summary rows newest first.
- Both filters are independently optional; allowed outcomes are `passed` and `blocked`, and contracts must exist in the versioned catalog. Repeated parameters and noncanonical cursor/limit strings return HTTP 400.
- Carry `nextCursor` into the next request as `before`, keeping the same filter values. Change filters by restarting at the first page.
- The dashboard has contract and result filters; the history and recent-score chart reflect the matching loaded rows. The four workspace totals intentionally stay global. A loading epoch prevents a late response from an earlier filter selection from replacing the latest one, and repeated load-older clicks are disabled while loading.
- SQL predicates are fixed, and values are parameter-bound. Filtering occurs before the page limit, so a page does not silently omit matching rows behind unrelated recent reports. No reports or migrations are modified.

## Verification and limitations

Five additional automated tests cover independent and combined filters, sparse cursor pagination during a newer insert, empty results, invalid or duplicated parameters, SQL-shaped input, and the generated Worker using the actual local SQL adapter. The real Node HTTP entry point was also exercised with four synthetic reports; the blocked-inventory filter returned exactly one report with four total workspace runs. The browser preview was blocked by the current local browser environment, so interactive dashboard rendering and rapid-selection behavior were not visually verified. The hosted D1 deployment was not altered or tested. These are local fixture results, not production metrics.

## Interview practice

Why not get the latest 20 rows and then filter in JavaScript? A matching row could be older than all 20 and never appear. Why use the database sequence rather than a page number when new events may arrive? A fixed cursor does not shift older pages when a newer record is inserted. Explain why the global counters remain unchanged when the history is filtered, and why neither filter is authorization.

ChatGPT/Codex implemented and tested this increment on Sophia Xu's behalf. Sophia should run it and extend it herself before making personal implementation claims.
