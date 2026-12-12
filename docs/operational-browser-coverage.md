# Operational browser acceptance and reference-test disposition

## Reviewed evidence

Application `b1a0ee49db25993a79b18cfcde04da79216b1d27` ran [83 browser checks](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840). The comparison archive `browser-comparison-16620113219.zip` contains `browser-48982642840.json` with **63 passes, 4 failed assertions, 14 timeouts and 2 skips**. The skipped cases require the private historical SQLite fixture in `legacy-real-data` and `legacy-center-e2e`. Synthetic API records do not certify either case.

Each of the 18 unsuccessful test names and statuses occurs in `comparable-baseline.json`. That baseline uses [the original run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977561887) and [the port-corrected reference run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651220) at `1d78e041eec786b449e275a36b1e1bdc8b44d818`. Comparing names and statuses identifies **0 new failing tests** in this set. The first blocked actions below come from comparing the trace diagnostics and selectors with their current implementations. A shared timeout alone cannot certify later steps.

The original tests, server, runtime, configuration and acceptance thresholds are unchanged. This supplement gives separate executable checks for the current React UI. OP-01 through OP-04 extend the previous [four-case evidence harness](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815271/artifacts/16619312040). The earlier run used a different revision. All cases below require fresh execution for each candidate.

## Original failures and supplemental scope

Each original location is in `tests/<name>.spec.ts`. F means an assertion failed. T means the test timed out. The last column identifies equivalent supported behaviors and exclusions. All 18 original failures remain visible.

| Original location | Status | First blocked assumption | Operational checks and limits |
| --- | --- | --- | --- |
| design-qa:8 | F | A 1400px viewport would contain a simulated 393px phone. PhoneFrame fills the viewport. | OP-01 checks actual widths 393/412, Home counts and purchase total. OP-08 checks vendor invoice navigation. No demo screenshot certification. |
| third-reference-qa:29 | T | The invoice button was directly visible at launch. | OP-05 opens the invoice from the center action. OP-06 saves and reloads a supplier opening balance with Arabic digits. |
| third-reference-qa:82 | T | First-run setup intercepted the drawer. | OP-01 creates and reloads a warehouse after real setup. OP-09 covers a supplier export. Inventory report export remains a different workflow. |
| fourth-reference-qa:33 | T | The old add button label no longer selects the center action. | OP-05 verifies four quick options, empty search, matching row and selected account. |
| fourth-reference-qa:82 | T | The purchases entry used the old metric-card selector. | OP-08 checks supplier menu actions and selected account. OP-09 decodes the exported workbook. |
| fifth-reference-qa:31 | F | The all-actions grid used quick-action classes. | OP-01 verifies 4 KPIs, 5 primary actions and 8 modules. OP-05 checks the separate quick sheet. The old dense design is superseded. |
| fifth-reference-qa:85 | T | First-run setup intercepted the drawer. | OP-10 scrolls the drawer, OP-01 opens warehouses. No outbound WhatsApp communication is attempted. |
| sixth-reference-qa:81 | T | First-run setup intercepted the drawer. | OP-10 verifies branding, scroll reachability and real settings. Historical activation mock is outside scope. |
| sixth-reference-qa:134 | T | The old purchases card and demo supplier were assumed. | OP-07 separates a real credit purchase from two cash purchases and verifies their running balances. |
| seventh-reference-qa:65 | T | First-run setup intercepted the drawer. | OP-10 opens database controls, names a backup and cancels without changing accounts or ledger. No cloud action, Telegram preview or legacy About claim. |
| seventh-reference-qa:101 | T | Old purchases metric-card selector. | OP-08 checks supplier context. OP-09 tests menu labels, workbook contents and category isolation. |
| seventh-reference-qa:192 | T | The old simple-entry launch label was missing. | OP-04 uses the journal action, searches, swaps accounts, rejects Arabic zero and compares persisted ledger data. |
| eighth-reference-qa:76 | T | Old purchases metric-card selector. | OP-02 checks empty USD, restored rial rows and refusal to convert without a rate. |
| eighth-reference-qa:122 | T | Old purchases metric-card selector. | OP-02 checks nine choices, filters by actual details, verifies the amount and zero balance, then clears. It exercises one filter, not nine independent searches. |
| eighth-reference-qa:189 | T | Old purchases metric-card selector. | OP-03 verifies line identity, quantity, total, original-size overflow and reset containment. |
| mobile-runtime:100 | F | KeyboardProvider delegates focus to native input and no simulated keyboard dock is mounted. | OP-11 checks focus changes, footer geometry and draft retention. Browser tests cannot measure Android IME animation. |
| mobile-runtime:129 | T | The simulated Pixel device picker is absent. | OP-11 resizes the actual viewport and checks input visibility. No simulated Android system chrome claim. |
| mobile-runtime:216 | F | The same missing keyboard dock blocked navigation checks. | OP-12 pushes through four levels, checks active headings, header visibility and focus, and pops back to the root using both controls. |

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

Report supplemental results separately. Any failure requires diagnostics from that run. A successful supplement cannot change a historical timeout, establish private dataset compatibility or approve a production release. Revert the test-only commit to remove the supplement.
