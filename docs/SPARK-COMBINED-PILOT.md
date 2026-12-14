# Combined Returns pilot: staging only

Uses synthetic source uploads and the Firestore emulator project demo-returns. Never point its scripts or test seeding at dad-returns. No production Firebase or billing changes.

The admin validator checks manifests, counts, duplicate sources and ownership before building any projection. The preview has no prices. The same approved batches produce canonical reservation IDs (pharmacy code, normalized item name, exact batch), with stable IDs across imports and staff assignments. Exact bound UID and currently active pilot generation gate the stock path. Transactional rules reject duplicate batches within one request, reject oversubscription across requests, and protect the ledger. Non-matching pharmacy/rep mappings and incomplete imports fail closed. Price data is separate. Latest-first pricing uses exact integer micros; two different prices on the same date without an order produce a finance hold, not rejection of a valid batch. Do not republish stock with a lower cap against a nonempty ledger; production refresh must reconcile previous reservations.

Tests:
- node --test test/spark-combined.test.mjs test/rep-pilot-view.test.mjs
- Firebase CLI or cached Firestore emulator, loopback only, single project demo-returns; run node test/spark-combined.emulator.mjs with FIRESTORE_EMULATOR_HOST set to that loopback address. Dependencies: firebase 11.10.0 and @firebase/rules-unit-testing 4.0.1.
- python test/check-synthetic-workbook.py (openpyxl; uses approved synthetic export rows and verifies the actual generated XLSX).

The administrator seed writer now has an emulator-only guard. It stages a single pharmacy under a 180-write cap including a receipt, verifies immutable documents after writes, resumes without duplicating them, and refuses conflicting stock. The combined rules require the verified receipt before activation and block edits to published seed documents. The emulator integration uses signed-in admin and role fixtures, proves interrupted staging cannot activate, resumes, verifies exact-UID access, checks a simultaneous last-unit race, revokes the pilot and rechecks read access. No synthetic credentials should be added to any live project.

Release gates still outstanding: wire representative submission and the approval screens to the combined ledger adapter, audit the actual Spark usage and imported assignments, review and adapt the test-only writer for live use, then run an approved one-pharmacy smoke test in the actual separate Firebase project before opening access to staff. Do not copy the emulator auth mocks, demo project override, sample transactions, or privileged fixture seeding into production.
