# Integrated Returns candidate — not deployed
This branch joins team account linking, catalog planning, and all five employee entry pages with the multi-request workflow. The old live Pages branch and existing single-request collections remain unchanged.

**Do not publish Firebase rules or open intake from this branch alone.** The parallel collections `team_pharmacy_assignments`, `team_batch_balances`, `team_batch_ledger`, `team_return_requests`, `team_finance_prices`, `team_finance_ledger` have no public write/seed permissions. The browser cannot create the rollout switch; the entitled provisioning step must first reconcile the actual existing completed uploads, account scopes, prices, and any earlier reservations, without resetting a ledger. If there is a team control document with `enabled:false`, the updated UI is closed; if it's absent, the candidate Pages retain the old interface. This branch does not activate the control document or alter the production settings.

Before user rollout:
1. Reconcile real catalog totals to the published imports and central scope directory, handle ambiguous rows, retain separate paid/bonus tiers, prove idempotent provisioning, and stop if prior reservations cannot reconcile.
2. Validate account linking and the actual UI on the authorized project. Finance approval writes a verified decision; connect the approved export format and validate receipt/rollback separately. Keep historical reports intact.
3. Basel publishes the verified complete production rules. No rule from this branch has yet been published. Do not enable the team gate until all dependencies are verified.

Verification commands:
- `firebase emulators:exec --config firebase.integrated.json --only firestore --project demo-returns "node test/spark-long.rules.test.mjs && node test/spark-rollout-plan.test.mjs"`
- `node test/spark-workspace-view.test.mjs` (jsdom) and `node test/returns-team-scope-plan.test.mjs`
- For the earlier approval regression and additive identity test, temporarily load the integrated rules in a scratch copy of their referenced rules files and run sequentially under project `demo-returns-approvals`.

## Catalog and finance increment
The team finance page now exports an approved request as a real XLSX and checks the stored line proofs and total. Codes that begin with zero stay text. Export permissions remain finance-only; no actual file was exported from production.
Run the read-only operator script against the authorized project with operator ADC: `node tools/returns-team-prepare.mjs --project=dad-returns`. It reads only completed existing sales uploads and account/scope/pilot records, caps the number of chunk reads, and reports counts/hold reasons without writing or printing any email, UID or row. It cannot substitute for Google identity confirmation. The production data itself was not run through this command.
After configuration and a reviewed ready result, an authorized operator can provision immutable records in pages by passing the exact `--apply=<planRevision>` plus the returned `--after` token. Each page checks that the sales completion receipts are unchanged and that neither live window is open; it aborts if any reservation or finance ledger already exists for either workflow. There is no switch-opening code. A partially written plan is safe to resume unchanged; if it conflicts, investigate; never clear records to force a retry.

## Production rollout for confirmed scopes only
Add `--covered-only` to the read-only command and to its corresponding paged apply commands. This does not open intake or confirm any identities. It excludes pharmacies unless both their representative and assigned supervisor have active, verified bindings and approved scopes. Missing approval roles, zero eligible batches, duplicate identities, conflicting sales assignments, and invalid quantities/prices for included pharmacies still stop the plan. Review the covered and excluded counts before applying the pinned revision.
