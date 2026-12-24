# Hands-on interview walkthrough

This project was implemented by ChatGPT/Codex on Sophia's behalf. Work through these exercises before claiming familiarity or adding a personal achievement bullet. Do not describe assistant testing as your own.

1. Start the server and run the synthetic sample. Explain why 12 records with four flagged records produces 67%, and why several errors on one record do not multiply the flagged-record count.
2. Inspect `inspectCSV` and trace the duplicate-ID rule. Explain why uniqueness applies within one snapshot, not across previous uploads.
3. Repeat the README curl command with the same key. Confirm the same run ID and only one history row. Change the amount while preserving the key and explain HTTP 409. Then use a new key.
4. Close/restart the server and explain why run history survives, which file stores it, and why that file is ignored by Git.
5. Run the tests. Explain the concurrent retry case and the unique SQL constraint that makes it reliable. Read the tests rather than quoting the count alone.
6. Trace a malformed CSV request: parser error, controlled 422 response, zero new rows. Compare this with a well-formed CSV whose data violates the contract: a saved blocked report.
7. Walk from the browser's Validate button through the REST handler, pure validator and parameterized INSERT. Explain the Worker/D1 versus Node/SQLite adapters.
8. Implement and test a real next improvement yourself, such as a second versioned contract, scoped retention or an accessible CSV correction preview. Record only what you actually did.

Questions to prepare: Why use SQL? Why an idempotency key as well as a content fingerprint? What happens after a timeout? Why does Origin checking not provide authorization? What changes for multiple users? Why aren't raw uploaded values stored? What would you measure before claiming production scale?
