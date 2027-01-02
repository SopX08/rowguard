# Keep the report the user actually selected

Previously, each history button fetched a report and displayed whichever response finished last. If an older request finished after a newer selection, the dashboard could display the wrong report. An outstanding history request could also replace the result of a new validation. This was a presentation race; it did not change stored reports or replay keys.

The saved-report controller now assigns a generation to each selection. A newer selection aborts the previous fetch and invalidates its generation. Only the current generation may publish a report, an error or a completed loading state. Cancellation reduces unnecessary work; the generation check remains necessary because cancellation is best effort and response processing may already have finished.

While a report is loading, the panel is marked busy, an explicit loading message explains that the previous report remains visible, and JSON download is disabled. Once the newest report arrives, downloads use that selected report. A current failure preserves the last valid report, restores its download and shows the normal error/reference message. Obsolete errors remain silent. Starting a sample/new validation invalidates history detail requests and disables history buttons until the write flow finishes; newly rendered history buttons also respect that state.

The controller is a small dependency-free browser module. Both the Node adapter and generated Worker serve it with a JavaScript media type, and the dashboard loads as an ES module. No API write semantics, database migrations, stored reports or deployment audience changed.

## Verification

The January 2 cloud run passed all **107 Node tests**, syntax checks, build and Worker artifact validation. Eight new tests cover out-of-order success, obsolete errors, abort rejection, explicit invalidation, current failure recovery, three rapid selections, the actual Node HTTP/SQLite entry point and generated Worker module delivery. Deferred promises deliberately allow an obsolete result to complete even after its abort signal is set; this checks the generation guard rather than relying solely on cancellation.

All 38 existing real HTTP API-contract scenarios still pass established OpenAPI 3.1 and JSON Schema response validation.

Browser QA used the actual dashboard assets and real Node HTTP entry point in an isolated synthetic SQLite database, behind a local test relay that delayed `slow-older.csv` detail by eight seconds. Selecting it and then `fast-latest.csv` kept the second report active. The loading indicator appeared, download was disabled while loading, and the actual JSON download contained the fast report's matching saved ID/filename. Starting a sample validation while another slow detail request was outstanding kept the new `sample-orders.csv` result (12 records, four flagged, 67% score), with no error. Rule filtering still worked. Screenshots are local synthetic evidence, not a hosted release.

The owner-private deployment and hosted D1 were not updated or verified. The generated Worker asset path is tested locally, not an actual hosted browser session. This scoped fix does not address every asynchronous UI flow: file reads, full history loading and long-running writes have their own state and deserve separate review. Cancelling a read is not a database transaction or a safe way to assume an in-flight write did not happen.

## Try and explain it

```sh
node --test test/report-selection.test.mjs
npm test
npm run build
npm run validate
```

Read the first regression test. It resolves the newest report first, then completes the old request despite its aborted signal. Explain why removing only `abort()` still keeps correctness but wastes work, while removing the generation check can let stale callbacks affect the UI. Next explain why a replay key identifies a write, a request ID identifies one HTTP attempt, and a selection generation identifies temporary browser intent. These three identifiers solve different problems.

A useful next scoped frontend task is to review asynchronous file reads so that a slow first file cannot overwrite a later chosen file. Do not combine that work with this saved-report fix or claim it has already been solved.

ChatGPT/Codex implemented and tested this change on Sophia Xu's behalf in January 2027. Sophia should run the tests and explain the tradeoffs before claiming personal implementation or testing work.
