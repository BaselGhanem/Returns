# Staged Returns workbench DOM integration test

This test uses DOM button clicks (JSDOM) against the actual Returns workbench and its Firestore rules in a local demo emulator. It deliberately uses only synthetic data. No production deployment or package installs in the production site are required.

With Node 20+ and Java available, install test dependencies in a temporary checkout:
```sh
npm install --no-save --package-lock=false firebase-tools@14.22.0 firebase@11.10.0 @firebase/rules-unit-testing@4.0.1 jsdom@26.1.0 xlsx@0.18.5
npx firebase emulators:exec --config firebase.spark-combined.json --only firestore --project demo-returns "node test/spark-workbench-ui.emulator.mjs"
```

The test seeds the demo through the staged index/reservation writer, blocks a rep who is not the authorized pilot account, and verifies duplicate batches, over-quantity, two-role transitions plus market and finance, returned-to-rep quantity corrections that refresh from the server, a finance split mismatch, and an actual four-row XLSX serialized and reread with pharmacy code 001 intact. It verifies file generation does not change approval status. The test injects its synthetic export pharmacy resolver; real staff export metadata access, Google sign-in, browser presentation/layout, and hosting are not tested by this harness.
