# Returns browser demo · synthetic data only

This preview intentionally has no connection to the actual Returns project. It will not run on GitHub Pages or with Firebase project dad-returns. It uses a fixed synthetic fixture and five mock roles; the dropdown is not a production sign-in mechanism.

Run from the repository root with Node 20+ and Java:

```sh
npm install --no-save --package-lock=false firebase-tools@14.22.0 firebase@11.10.0 @firebase/rules-unit-testing@4.0.1 xlsx@0.18.5 esbuild@0.25.12 playwright-core@1.55.0
npx firebase emulators:exec --config firebase.spark-combined.json --only firestore --project demo-returns "node test/serve-spark-workbench-demo.mjs"
```

Open `http://127.0.0.1:8187/` on the same machine. The web server listens only on 127.0.0.1 and serves only named fixture assets. If your Linux browser has limited fonts, the server tries Noto Sans Arabic from the system; set `RETURNS_DEMO_FONT_PATH` to a local TrueType Arabic font as needed. No external assets are loaded.

Submit a request as مندوب. Copy the request ID, change the synthetic role, paste the ID, and continue in order. Use a fresh emulator to reset its sandbox. To run the Chromium smoke test, while the fixture server is running in the same network namespace, set `CHROMIUM_PATH` to an installed Chromium binary and run `node test/spark-workbench-browser.smoke.mjs`. The test sets form input values through the DOM, clicks the actual UI buttons, verifies network calls remain local, and checks the XLSX download. `RETURNS_DEMO_SCREENSHOT` is an optional output path.

Do not promote this fixture route to a live site. A real pilot needs a separately wired Google-auth-coded route, verified representative and approver account/role bindings, one restricted pharmacy, a published verified pilot index and a trusted staff export metadata reader, and separate approval to deploy the relevant rules/allow real writes.
