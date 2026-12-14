# Single-request Returns launch candidate

This branch does not deploy anything. Existing read-only pilot and normal imports stay on the current production rules. The candidate is for one non-invoiced trial with one assigned pharmacy, one hand-picked eligible batch, one server-fixed request ID and five explicitly identified active Google accounts. The normal representative page is not switched to this workflow. Do not promote the older emulator page or reuse mock role selection on a live site.

## Tests before activation
1. Run `node --test test/returns-live-trial-guard.test.mjs`.
2. Install the same pinned Firebase emulator packages used for the existing workbench; run `firebase emulators:exec --config firebase.single-trial.json --only firestore --project demo-returns-single-trial "node --test test/returns-live-rules.emulator.mjs"`. Use no production credentials or live data.
3. Rehearse on local fixtures: existing admin imports; active read-only pilot; Google role and exact account binding; reject an unassociated pharmacy/batch, excess, reused request ID, wrong approver, wrong finance amount; revoke after export; ensure no invoice was sent.

## Production handoff (not performed)
Using the existing admin session for `dad-returns` only, confirm the active generation and the five separate role identities. Build and independently reconcile a one-batch stock and finance proof using completed manifests and the approved latest-sale-first rule; do not seed from untrusted client-entered quantities or unresolved prices. Preserve original sales and read-only pilot. Only after the candidate passes the emulator, stage the single controlled request, enter explicit expiration, and publish the candidate rules with the workflow gate absent. Re-test existing sign-in, admin upload scopes and read-only access before creating that gate.

Use the dedicated candidate page, follow the exact five accounts in sequence, and verify request, ledger, and finance quantity before downloading **RETURNS-TRIAL-NOT-FOR-BILLING.xlsx**. Do not import the spreadsheet into an invoicing system. Disable the gate to close writing; retain the audit records. A full rollout stays separate and needs multi-batch entry, migration/reconciliation, monitoring, and a release decision after the real pilot. No billing changes.
