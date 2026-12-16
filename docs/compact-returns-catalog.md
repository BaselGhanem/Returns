# Compact Returns catalog (staging only)

The existing rollout requires separate stock and price documents per pharmacy/product/batch, plus tier documents. With 2,093 pharmacies and 245,925 validated balances, its minimum is 493,943 document writes before tiers; do not run that loader against Spark. The registered free limit is 20,000 writes per day (https://firebase.google.com/docs/firestore/quotas).

Use the offline planner in staging/returns-compact-catalog.mjs. It creates bounded, deterministic stock and finance pages while keeping audiences separate. This is a tested preparation format, not a deployable replacement for the Firestore rules or live clients. No customer data belongs in this repository.

Before production, verify an exact packed count against the authorized approved inputs, add versioned scoped page readers and read-only client rules, keep the reservation ledger per batch and transaction limits unchanged, test finance, audit and isolation using the emulator, then provision through authorized IAM with the gate closed. A required missing or unverified team member must not silently broaden scope. Do not publish existing uncompressed rules as the final compact release.

## Compact integration candidate
- `firestore.returns-compact.candidate.rules` shares the existing live-pilot and historical-import rules but uses schema 2 for general intake. Old flat team records cannot be used in compact mode.
- `firebase.compact.json` references this ruleset and `firestore.indexes.json`. Stock pages are rep-scoped; price pages are finance-only. Per-batch reservation and payment records are nested under the authorized immutable page, not stored in a shared accumulator. Counters, quantity corrections, rejection release, and finance pricing are verified together.
- The staged role entry can verify the accounts while a schema-2 gate is disabled, but it never exposes a submit control until the gate is enabled by a trusted owner. It cannot fall back to the expired pilot. Do not switch the production Pages branch during prep.
- The trusted catalog command now generates compact documents and refuses a production write plan beyond 18,000 compact documents. It never opens intake. It needs a reviewed scope for each eligible named team member and trusted IAM.
- Before a real launch, verify actual scope coverage and assignments, regenerate the exact manifest on approved receipts, test provisioning in an isolated environment, have the owner authorize and publish this release's rules and indexes, verify admin and per-role entry with the gate closed, and only then separately decide to open intake. No reupload is needed.

Provisioning resumes via --after and can use an explicit --pages=N (up to 90) with the matching --apply revision. This reads sales once per invocation rather than once per page. Inspect live quota headroom first; the script does not infer consumption from other clients.

## Verify and activate the prepared one-team release

Run this from this branch with the existing Firebase Admin application-default credentials for `dad-returns`, after the compact rules and indexes have been published.

```powershell
node tools/returns-activate-intake.mjs --project=dad-returns
```

This read-only command checks the existing compact catalog, approved mapping, one active Google-confirmed account for each workflow role, and the absence of active pilot intake or unreconciled reservations. It reports the current plan revision and the scope counts.

To open intake for that catalog after approving the read-only result, use the exact `planRevision` printed by the command as the value of `--activate`. The command performs the checks again, writes the server-side intake control, and reads it back. Firebase Authentication, role assignments, and Firestore rules are managed independently.

An open control document confirms activation. Confirm the release by signing in as the assigned representative, submitting an authorized return, and moving it through the existing approvals to the finance export.
