# Compact Returns catalog (staging only)

The existing rollout requires separate stock and price documents per pharmacy/product/batch, plus tier documents. With 2,093 pharmacies and 245,925 validated balances, its minimum is 493,943 document writes before tiers; do not run that loader against Spark. The registered free limit is 20,000 writes per day (https://firebase.google.com/docs/firestore/quotas).

Use the offline planner in staging/returns-compact-catalog.mjs. It creates bounded, deterministic stock and finance pages while keeping audiences separate. This is a tested preparation format, not a deployable replacement for the Firestore rules or live clients. No customer data belongs in this repository.

Before production, verify an exact packed count against the authorized approved inputs, add versioned scoped page readers and read-only client rules, keep the reservation ledger per batch and transaction limits unchanged, test finance, audit and isolation using the emulator, then provision through authorized IAM with the gate closed. A required missing or unverified team member must not silently broaden scope. Do not publish existing uncompressed rules as the final compact release.
