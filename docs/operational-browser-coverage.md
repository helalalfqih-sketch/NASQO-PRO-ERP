# Operational browser acceptance and reference-test disposition

## Reviewed evidence

Application `b1a0ee49db25993a79b18cfcde04da79216b1d27` ran [83 browser checks](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840). The comparison archive `browser-comparison-16620113219.zip` contains `browser-48982642840.json` with **63 passes, 4 failed assertions, 14 timeouts and 2 skips**. The skipped cases require the private historical SQLite fixture in `legacy-real-data` and `legacy-center-e2e`. Synthetic API records do not certify either case.

Each of the 18 unsuccessful test names and statuses occurs in `comparable-baseline.json`. That baseline uses [the original run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977561887) and [the port-corrected reference run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651220) at `1d78e041eec786b449e275a36b1e1bdc8b44d818`. Comparing names and statuses identifies **0 new failing tests** in this set. The first blocked actions below come from comparing the trace diagnostics and selectors with their current implementations. A shared timeout alone cannot certify later steps.

The original reference tests and their acceptance thresholds remain unchanged. This supplement gives separate executable checks for the current React UI. OP-01 through OP-04 extend the previous [four-case evidence harness](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815271/artifacts/16619312040). The earlier run used a different revision. All cases below require fresh execution for each candidate.

## Original failures and supplemental scope

Each original location is in `tests/<name>.spec.ts`. F means an assertion failed. T means the test timed out. The last column identifies equivalent supported behaviors and exclusions. All 18 original failures remain visible.

| Original location | Status | First blocked assumption | Operational checks and limits |
| --- | --- | --- | --- |
| design-qa:8 | F | A 1400px viewport would contain a simulated 393px phone. PhoneFrame fills the viewport. | OP-01 checks actual widths 393/412, Home counts and purchase total. OP-08 checks vendor invoice navigation. No demo screenshot certification. |
| third-reference-qa:29 | T | The invoice button was directly visible at launch. | OP-05 opens the invoice from the center action. OP-06 saves and reloads a supplier opening balance with Arabic digits. |
| third-reference-qa:82 | T | First-run setup intercepted the drawer. | OP-01 creates and reloads a warehouse after real setup. OP-17 decodes four sheets from the movement workbook and reconciles a purchase with stock, excluding another warehouse. |
| fourth-reference-qa:33 | T | The old add button label no longer selects the center action. | OP-05 verifies four quick options, empty search, matching row and selected account. |
| fourth-reference-qa:82 | T | The purchases entry used the old metric-card selector. | OP-08 checks supplier menu actions and selected account. OP-09 decodes the exported workbook. |
| fifth-reference-qa:31 | F | The all-actions grid used quick-action classes. | OP-01 verifies 4 KPIs, 5 primary actions and 8 modules. OP-05 checks the separate quick sheet. The old dense design is superseded. |
| fifth-reference-qa:85 | T | First-run setup intercepted the drawer. | OP-10 scrolls the drawer, OP-01 opens warehouses and OP-19 opens local WhatsApp settings, checks focus and verifies Back discards an unsaved edit. External HTTP requests are blocked and counted in OP-19. |
| sixth-reference-qa:81 | T | First-run setup intercepted the drawer. | OP-10 verifies branding, scroll reachability and real settings. Historical activation mock is outside scope. |
| sixth-reference-qa:134 | T | The old purchases card and demo supplier were assumed. | OP-07 separates a real credit purchase from two cash purchases and verifies their running balances. |
| seventh-reference-qa:65 | T | First-run setup intercepted the drawer. | OP-10 checks cancellation. OP-18 downloads a named backup and verifies the manifest checksum, voucher, journal and issued numbers. No cloud action, Telegram preview or legacy About claim. |
| seventh-reference-qa:101 | T | Old purchases metric-card selector. | OP-08 checks supplier context. OP-09 tests menu labels, workbook contents and category isolation. |
| seventh-reference-qa:192 | T | The old simple-entry launch label was missing. | OP-04 uses the journal action, searches, swaps accounts, rejects Arabic zero and compares persisted ledger data. |
| eighth-reference-qa:76 | T | Old purchases metric-card selector. | OP-02 checks empty USD, restored rial rows and refusal to convert without a rate. |
| eighth-reference-qa:122 | T | Old purchases metric-card selector. | OP-02 checks the amount and zero balance. OP-20 runs all nine search modes against two purchases, verifies field isolation and restores the complete statement after closing each mode. |
| eighth-reference-qa:189 | T | Old purchases metric-card selector. | OP-03 verifies line identity, quantity, total, original-size overflow and reset containment. |
| mobile-runtime:100 | F | KeyboardProvider delegates focus to native input and no simulated keyboard dock is mounted. | OP-11 checks focus changes, footer geometry and draft retention. Browser tests cannot measure Android IME animation. |
| mobile-runtime:129 | T | The simulated Pixel device picker is absent. | OP-11 resizes the actual viewport and checks input visibility. No simulated Android system chrome claim. |
| mobile-runtime:216 | F | The same missing keyboard dock blocked navigation checks. | OP-12 exercises four levels, active headings, visible headers and focus. OP-16 records initial and subsequent rendered frames in both directions with reduced motion enabled. |

## Execution evidence

* [Initial run 48987106064](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987106064) on `b1a0ee49db25993a79b18cfcde04da79216b1d27` passed 11/12. [Artifact 16621862820](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987106064/artifacts/16621862820) shows OP-01 expected 175 but Home displayed zero. Setup sets the default warehouse in `server/businessSetup.ts`. The read projection in `src/dashboard/model.ts` filters by that warehouse. Both free purchases initially had an empty warehouse ID. An isolated SQLite comparison using `readHomeDashboard` reproduced zero for unassigned purchases and 175 for the same purchases assigned to the selected warehouse. The fixture now verifies the configured warehouse ID and name before posting. The expected 175 stayed unchanged.
* [Corrected run 48987376571](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987376571/job/150673861978) on `83edb9d0ab739fc0987c51ab0c10dca06920799a` passed **12/12** in 51.2 seconds on Node 24.12.0 and Chrome 158.0.8127.88. [Artifact 16622073820](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987376571/artifacts/16622073820) contains a single passing execution for each case and zero skips. Its SHA-256 is `db604fe397597073343f553a70e92867ec3e5b92f94b87047fdf1a16f2ee561b`. The observed test file SHA-256 was `aa7499f662e8990bfc847c37157eddcc9d881e527c3ce5cb588b2232ad2d348d`. There were no changes under `src`, `server` or `tests` between the two application revisions. The evidence workflow supplied the test file independently.
* [Run 48988205958](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988205958/job/150676482380) on `1661610d4272f3ceac30f97dcfe0e7ca36772d19` passed **16/16** in 90.5 seconds with no skipped or retried tests. [Artifact 16622995031](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988205958/artifacts/16622995031) SHA-256 `c517837dbc9f989860825ba97fc881bbce87fc98a18392faf67f3e5dc573fd4a` records test file `ef0967d77f0932d16f78b728389392242ddef6489dbef5cdb83abfcec812faa8`. OP-13 rejects invalid receipt input and checks a 1,234.56 voucher with a balanced journal. OP-14 checks an actual fiscal lock refusal, no financial mutation and a single inline error with no obstructed Save control. OP-15 checks 13 invalid invoice inputs followed by a corrected 305 sale with 8 units left and a 50,500 minor-unit journal on each side. OP-16 records 12 samples for each navigation direction, starting with the first DOM activation. All 24 had one active visible screen at x=0 and right=427, with opacity 1.
* [Run 48988604727](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988604727/job/150677741270) on `47253dd794e025a11c11ade26f1dd33490f25c15` passed **19/20**. [Artifact 16622713290](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988604727/artifacts/16622713290) SHA-256 `bcbb31d65fbdc2b5e7d12472fb2439ddc0a599bee5725e69d98c7f6c0dc0eac6` shows OP-17 failed before reaching the workbook. The East warehouse response also contained the unrelated West item, exposing its catalog quantity of 70 and average cost of 80 despite a local available quantity of zero. The 15:00 UTC hour change occurred during OP-05, which passed. OP-17 started at 15:01:11 UTC. OP-18 verified a downloaded backup, OP-19 verified settings navigation without external traffic and OP-20 exercised all nine statement search modes.
* [Run 48988929967](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988929967/job/150678720063) on `d35a05462629fce26bc18e22d01c40267653e8bc` passed **20/20** in 108.0 seconds with no skips or retries. [Artifact 16622603302](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48988929967/artifacts/16622603302) SHA-256 `1c8fb24228e98a59a9fe050cf89cacf0cd045a6a38f50058225c436c428a3548` records Chrome 158.0.8127.88 and Node 24.12.0. Both 20-case runs used the identical test file SHA-256 `d841c3d3a924904b955947f1c0ecbf12d7fd06f6fdc8f679ec2f9223139f1a7f`. With the warehouse scope applied to the report API, OP-17 checked the response, rendered table and downloaded XLSX. The purchase of 3 units at 150 raised the quantity from 10 to 13 and the stock value from 1,000 to 1,450. The workbook included the correct warehouse, movement, balance and item card. No worksheet included the West item. The persisted financial state matched the snapshot taken before export.

## Reproduce

Use an isolated checkout with Node 24 and Chromium. The configured server uses one ephemeral database. Run serially, keep its port free and avoid concurrent Playwright processes in the same checkout. The suite checks the loopback endpoint and exact test database path before it can reset the test workspace. Fixtures use server APIs and SQLite without mocks or external accounts.

```sh
npm ci
npm run check:runtime
export MOBILE_RUNTIME_TEST_PORT=4173
export PLAYWRIGHT_CHROMIUM_EXECUTABLE="$(command -v google-chrome || command -v chromium)"
PLAYWRIGHT_JSON_OUTPUT_NAME=operational-browser.json npx playwright test tests/operational-browser.spec.ts --workers=1 --reporter=line,json
```

For the untouched reference tests, use their expected Chrome channel and port 4173 in a fresh checkout.

```sh
MOBILE_RUNTIME_TEST_PORT=4173 npx playwright test tests/design-qa.spec.ts tests/*-reference-qa.spec.ts tests/mobile-runtime.spec.ts --workers=1 --reporter=line
```

Report supplemental results separately. Any failure requires diagnostics from that run. A successful supplement cannot change a historical timeout, establish private dataset compatibility or approve a production release. To remove the supplement, revert the test and coverage commits in reverse order. No application data migration is involved.
