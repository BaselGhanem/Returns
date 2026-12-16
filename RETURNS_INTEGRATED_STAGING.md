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
