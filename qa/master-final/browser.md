# Current React route checks · supplementary evidence

Run against a disposable checkout of the exact target source, after npm ci and installation of Chromium. Copy modern-reference.spec.ts to tests/ in that checkout. Keep the application, Playwright configuration and all original suites unmodified.

```sh
MOBILE_RUNTIME_TEST_PORT=4173 PLAYWRIGHT_CHROMIUM_EXECUTABLE="$(command -v google-chrome)" \
  npx playwright test tests/modern-reference.spec.ts --reporter=line
```

Use a free port. Do not run concurrently with any other spec sharing that workspace. The spec checks local loopback, the explicitly supplied port and Playwright's test database path before resetting only that test database. No external fixture, real company data or credentials are needed.

The four new checks use the live Web API and a fresh SQLite workspace at the current application's supported routes.

* Exercise responsive card counts, navigate the real drawer, save a warehouse and verify it after loading the site again.
* Verify currency isolation for cash supplier invoices, retain the original currency when conversion is unavailable, assert all nine search modes are listed, filter by details, check the selected amount and running balance, and clear the filter.
* Inspect the stored free-invoice line quantity and total in the preview, then check containment at actual size and fit zoom.
* Search and swap journal accounts, submit Arabic zero, check the validation alert and compare the full ledger snapshot before and after.

## Reproduction of the archived references

The reference pilot at [48978651220](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651220) ran on 1d78e041eec786b449e275a36b1e1bdc8b44d818 with the original hardcoded port 4173. The three artifact IDs are 16618447020, 16618384050 and 16619300394. The 15 original failures have observable initial causes:

| Count | First blocked assertion | Current contract |
| ---: | --- | --- |
| 6 | Missing .metric-card purchase shortcut | Purchase module uses home-module-purchases. A fresh store has no named historical cash supplier or fixture invoices. |
| 4 | Drawer click intercepted by business-setup-modal | A fresh workspace legitimately opens onboarding. |
| 3 | Missing exact Add, New invoice or Simple entry controls | The home page uses module-specific actions and distinct sales and purchase actions. |
| 1 | Expected .quick-action list | The real dashboard uses home-action-* tiles. |
| 1 | Expected fixed 393px width at 1400px, observed 1400px | PhoneFrame fills the viewport. |

The separate mobile runtime suite assumes an onscreen keyboard dock and Pixel device picker. MobileRuntime currently mounts the real input provider and a responsive viewport. Native OS keyboard and Android device acceptance require device tests.

A failure before a later assertion leaves that later behavior unverified. The new checks do not certify the archived visual references, external sharing, legacy private datasets, Android device behavior or the entire ERP. Keep the original failure counts and skips visible as separate results.

## Supplementary execution

The first attempt [48979598113](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979598113) used mouse clicks in a touch-enabled context. All four tests reached the dashboard then failed at their first navigation assertion. The second attempt used Playwright tap in the same touch-enabled context, waited for network idle and logged input events. The change preserved each target screen and its assertions. It does not isolate which input or timing difference caused the first failure.

[Run 48979815271](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815271) on application ab37d44c562c5e9c8f894815d753eaf2b95dd314 passed 4/4 in 19.3 seconds. [Artifact 16619312040](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815271/artifacts/16619312040) contains the exact source, Chrome 158.0.8127.88, Node v24.12.0, exit 0, touch and click events and all four results. The evidence-only spec SHA-256 was d2d3a28ae753c02f97b6875619c3fc864b247c2047e69b8509b812293d3dc262.

## Full run and independent comparison

The complete [candidate run 48979155261](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155261) has 61 passed, 19 failed including timeouts, and 2 skipped out of 82. The private historical input was unavailable. The synthetic import succeeded and does not certify private data. All 15 design/reference failures and all three simulated keyboard/device failures match the original first failures on 1d78e04 by suite and exact title, status and first blocked selector or geometry. For mobile-runtime, the baseline source was artifact 16618013515 of run 48977561887. For all seven design/reference suites, the comparison source was the corrected-port run 48978651220. See reference-comparison.json for individual artifact IDs.

One extra failure occurred in hybrid-back-resume at the rapid double-press check. The failed assertion matched both Screen 2 and the exiting Screen 3. This observation is consistent with an animation race. A target-aware transition check and repeated runs are needed before concluding the cause. The four supplemental checks are separate from these results.
