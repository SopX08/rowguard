# Bounded JSON request ingestion

The December 29 increment closes a concrete media-type validation gap and adds a bounded request-body read. The previous implementation accepted any type starting with `application/json`: a real HTTP probe saved synthetic reports sent as `application/jsonp` and `application/json; charset=iso-8859-1` (both HTTP 201). The existing oversized-body check correctly returned 413 and is preserved.

## Supported behavior

The shared API accepts `application/json`, case-insensitively, optionally followed by one `charset=utf-8` parameter. Whitespace and double-quoted UTF-8 values are accepted. Lookalike types, other encodings, duplicate parameters, trailing semicolons and unsupported extra parameters return **415**. This is the application's deliberately narrow supported media-type policy, not a general-purpose MIME parser. The normal dashboard sends supported JSON unchanged.

`src/body.mjs` reads at most **160,000 bytes**. The boundary is inclusive and counts UTF-8 bytes, not characters. Decoding is strict UTF-8; malformed JSON, invalid encoding and body-source failures return **400**. CSV-specific bounds still apply after JSON parsing. These failures occur before report insertion.

A **10,000 ms total body-read deadline** begins when the accepted body reader is created, after headers and routing. Receiving more chunks does not reset it. A stalled or continuously incomplete body returns **408** with advice to retry using the same idempotency key. This bounds asynchronous body reading; it does not preempt synchronous parsing, count time before the handler receives headers, or provide a service latency guarantee. The optional in-process timeout used by focused tests is not a request parameter or exposed environment override.

Cancellation is best effort and is not awaited before an error response. Otherwise an uncooperative stream could hold the error response indefinitely. The Node adapter suppresses body-stream cancellation and closes failed POST connections after delivering their error: cancelling the Node-backed Web stream can destroy the response socket or leave a pooled connection unusable. An actual stalled HTTP test found this during implementation; the final test receives 408 and then verifies healthy requests and safe replay. The direct/Worker API retains best-effort cancellation by default.

## Preserved semantics

- No SQL migration, saved report rewrite, retention deletion or judged-project change.
- Valid uploads still return 201; identical retries return 200 with the same report ID; changed-content retries remain 409.
- Unsupported or incomplete requests create no history row. An aborted read cannot later insert a report.
- The generated Worker includes the same body module, tested locally with the SQLite adapter. Benchmark source provenance now includes that module; old benchmark artifacts remain historical observations rather than being relabeled.
- No raw request content or source exception detail is put into controlled body-error messages.

## Verification

Thirteen new focused tests cover supported/rejected media types, absent/empty/malformed bodies, invalid UTF-8, the byte boundary and multibyte chunks, a stalled stream, cancellation that never resolves, a whole-body deadline despite periodic chunks, source errors, invalid trusted configuration, no-write/retry behavior, the actual Node HTTP entry point and generated Worker execution.

The real HTTP case deliberately leaves a body incomplete and waits for the production default deadline, rather than claiming a fast synthetic timer proves socket behavior. It verifies 415, 413, 400, 408, closed failed connections, no history inserts from rejected requests, a subsequent 201, 200 replay and the served dashboard. The full local suite passed **85 tests**, with syntax, build and artifact validation. Check the matching remote CI run for this commit's result.

Browser QA separately confirms normal dashboard uploads and saved-history reopening. The actual browser saved both sample contracts, reloaded their two-run history, and reopened the inventory result while Orders v1 was selected. The screenshot is an authentic cloud-browser capture using explicitly synthetic data.

![Dashboard saved-history regression after shared request-ingestion changes](screenshots/dashboard-ingress-dec29.jpg) The owner-private hosted deployment was not changed; deployed Worker/D1 timeout and cancellation behavior remain unverified. No claim of production DoS resistance, concurrency capacity, header-timeout coverage, authentication, rate limiting or multi-user isolation is made.

## Reproduce and learn

```sh
npm run check
node --test test/body.test.mjs
npm test
npm run build
npm run validate
```

The focused suite takes at least ten seconds because it exercises the actual default body deadline. All databases are disposable synthetic fixtures.

1. Explain why `startsWith('application/json')` accepts `application/jsonp`. Add a rejected media-type case yourself.
2. Compare UTF-8 character count and byte count at the size boundary.
3. Trace why a timeout must stop the API before SQL insertion, and why a later retry needs the original idempotency key.
4. Explain the difference between a total-body deadline, an inactivity timer and a headers timeout. Follow the Node socket regression to see why stream-only tests were insufficient.

ChatGPT/Codex implemented and tested this work on Sophia Xu's behalf. The project demonstrates inspectable engineering decisions; it does not claim she personally authored or tested them. Only describe personal work she actually performs when preparing resume or interview material.
