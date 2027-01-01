# Exercise the API contract

[openapi.json](openapi.json) is an OpenAPI 3.1 / JSON Schema 2020-12 description of the existing API. It covers health, contract catalog/details and run create/list/detail, including the newer `x-request-id` reference and history filters. No route, migration, stored report, hosted D1 data or demo audience changed. It does not describe authentication, tenant isolation or a retention API; those do not exist.

## Run real examples

With Node 24, from the repository root:

```sh
npm run contract:examples
npm test
```

The examples launch `src/server.mjs` on an ephemeral loopback port against a fresh temporary SQLite database. They have no external URL/database option and remove the synthetic database on completion. `--json` prints response evidence for inspection:

```sh
node scripts/api-contract-examples.mjs --json > /tmp/rowguard-contract-evidence.json
```

For the established OpenAPI validator and full observed response-schema checks, use Python 3.12 and the pinned development dependencies:

```sh
python3 -m venv .venv-openapi
.venv-openapi/bin/python -m pip install -r requirements-openapi.txt
.venv-openapi/bin/python scripts/validate-openapi.py
```

`openapi-spec-validator` validates the specification; `jsonschema` uses Draft 2020-12, reference resolution and format checks to validate all 38 actual response bodies and request-reference headers. CI performs this check after the Node tests, preserving the existing pinned Node 24 actions, build and artifact validation. Python and its dependencies are development tools, not application runtime dependencies. No hosted spec URL is served.

To explore one request manually, start a **separate fresh synthetic database** in one terminal:

```sh
DATA_FILE=/tmp/rowguard-learning-synthetic.sqlite npm start
```

In another terminal:

```sh
curl -i http://127.0.0.1:4173/api/runs \
  -H 'Content-Type: application/json' \
  --data-binary @docs/examples/create-blocked-inventory.json
```

The first response is 201 with `replayed: false`, `outcome: blocked` and one invalid record: correct CSV headers plus a negative quantity are a reportable data-quality violation. Repeat the **exact** request: status 200, `replayed: true`, same run ID, fresh `x-request-id`. Changing the filename with the same key returns 409. Wrong CSV headers return 422 with no saved report. Use the original key and exact content after a write whose outcome is uncertain; a request reference is not a replay key. Stop the learning server and remove only your own temporary learning database when finished. The automated workflow manages its own unique directory instead.

## Pagination and validation decisions

`GET /api/runs?contract=inventory-v1&outcome=blocked&limit=1` can return an older matching report behind a newer passing orders report. Filtering runs in SQL before the page limit. `stats` stays global, regardless of filters/cursor/limit.

Use `nextCursor` as `before` with the **same** contract and outcome. Changing filters should restart without a cursor. A cursor is an exclusive sequence boundary, not a signed/filter-bound token or snapshot. The current server accepts that boundary with another filter; the caller is responsible for preserving its intended scope. A newer insert does not shift an older page.

History rejects repeated `limit`, `before`, `contract` or `outcome`, even with identical values. Cursor and limit strings must be canonical positive decimal integers; no zero, leading zeros, signs, whitespace or exponents. Limit is 1–100, cursor is at most 9007199254740991, and unknown contract/outcome values return 400. Unknown query names are currently ignored. This duplicate rejection applies to **history**; `/api/contract` currently selects the first repeated `version` value. The specification and executable examples document that existing difference rather than asserting stricter behavior.

POST accepts only UTF-8 JSON with the documented media type; bounds include 160,000 request bytes, 120,000 CSV bytes, 1,000 records, 4,096 characters per field and a 10-second total body-read deadline. These byte/content constraints are described explicitly because a JSON Schema string length alone cannot encode all CSV parsing behavior. Some input validation precedes replay lookup; an invalid changed payload may return 400/422 rather than 409.

## Verified results and limits

The January 1 cloud run passed all 99 Node tests, syntax/build/artifact checks and established OpenAPI validation. All 38 real local HTTP scenario responses matched the declared schemas. Scenarios include 201 blocked creation, exact 200 replay, 409 conflict, no-write 422 schema rejection, 400 unknown contract/invalid or repeated history parameters, 403 origin, 404 missing report, 413 body bound and 415 media type. They also exercise sparse filtered pages with an intervening insert, global totals and fresh request IDs. The existing ingress suite separately exercises the real 10-second HTTP timeout and other stream boundaries.

This is example-based validation, not exhaustive proof of conformance. Generic 500 failures are described but not fault-injected by these examples. No hosted D1, private deployed behavior or interactive browser controls were validated for this increment. Local synthetic results are not production performance or adoption claims. The requirements are fully version-pinned; dependency installation still needs package-network availability. No new runtime package is introduced.

## Learning exercises

1. Run the inventory example twice. Identify which ID stays stable, which changes and why.
2. Change only the filename under the same key; then try wrong headers. Explain why conflict and input rejection are different.
3. Run the automated examples, locate `older-matching-filter` in the JSON, and compare the single returned inventory row with global totals of two runs. Explain why filtering a prelimited client page would fail.
4. Follow the next cursor while a newer run arrives. Explain sequence boundaries and why filters are not authorization.

ChatGPT/Codex implemented the contract, examples, validation and tests on Sophia Xu's behalf in January 2027. Sophia should run and explain the examples before claiming personal implementation or testing work.
