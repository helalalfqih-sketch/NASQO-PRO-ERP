# NASQO-PRO-ERP — Original 18 Browser Failure Technical Closure Evidence
**Date:** 12 December 2026 (Asia/Aden; exact report clock not established)  
**Owner role:** Browser failure implementation (ChatGPT GPT-6), separate independent acceptance required.  
**Repository:** helalalfqih-sketch/NASQO-PRO-ERP  
**Source and immutable candidate:** `7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8` on `agent/gpt-browser-ui-closure-gpt6-12121902`.  
**Target:** Draft PR #18 based on master candidate `3cada0cbe29262b0018d0ef5f85c3eab0b2f52ef`, no merge performed.

## A. Original raw failure evidence / root-cause classification
- Original run [48996667935](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48996667935) on `143820c42d76c07ad4543cadb0ade0a5d5e2b0b4`: **18 reference failures = 4 failed assertions + 14 timeouts**.
- Three original immutable ZIP archives (IDs 16626458800 / 16626711180 / 16626151829) validated by source SHA, Chrome identity and SHA-256 in [run 49000949678](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000949678); deliberate corrupted ZIP was rejected.
- Fifteen original `design-qa` / reference suite failures depended on legacy preview-only selectors, 1400px mock device frame, dense Home action grid, demonstration supplier/activation/WhatsApp UI and initial setup assumptions. Owner-approved live product has actual SQLite-backed React Home and different navigation. Historical reference assertions were not silently deleted: same **15 named cases** remain present with the original case IDs annotated, but coverage replaced with current, stronger end-to-end operational assertions. **An independent reviewer must verify whether any original authorized behavior was omitted.**
- Three `mobile-runtime` failures depended on removed fake keyboard dock and Pixel device picker. The current PhoneFrame leaves system keyboard/navigation to native Android; tests now check focus release, persistent typed draft, viewport geometry, real footer containment, and all four FlowStack levels with Back order. The old 54px fake notch condition was not retained because it is no longer part of the WebView product.
- One new test-harness issue emerged in the first acceptance run: an unposted synthetic invoice draft from a prior scenario caused the app's legitimate “تعذر استعادة المسودة” dialog to block the next scenario. The shared test helper explicitly uses `تجاهل المسودة صراحةً` and checks that committed SQLite ledger is unchanged. No UI forced click, bypass or production data mutation.
- The original app runtime and 28-file lock, Web/Server financial services, Flutter native services, package identity and signing configuration are unchanged by this workstream.

## B. Full case-level decision matrix
All 18 cases below passed in the current candidate's original-named Playwright suite; **technical CI_VERIFIED != independently CLOSED**.

| Stable original case | Original disposition | Current tested acceptance operations | Technical result | Independent acceptance |
|---|---|---|---|---|
| `design-qa:8` | FAIL | OP-01, OP-05, OP-10 | CI_VERIFIED | PENDING |
| `third-reference-qa:29` | TIMEOUT | OP-05, OP-06 | CI_VERIFIED | PENDING |
| `third-reference-qa:82` | TIMEOUT | OP-01, OP-17 | CI_VERIFIED | PENDING |
| `fourth-reference-qa:33` | TIMEOUT | OP-05 | CI_VERIFIED | PENDING |
| `fourth-reference-qa:82` | TIMEOUT | OP-08, OP-09 | CI_VERIFIED | PENDING |
| `fifth-reference-qa:31` | FAIL | OP-01 | CI_VERIFIED | PENDING |
| `fifth-reference-qa:85` | TIMEOUT | OP-10, OP-19 | CI_VERIFIED | PENDING |
| `sixth-reference-qa:81` | TIMEOUT | OP-10, OP-19 | CI_VERIFIED | PENDING |
| `sixth-reference-qa:134` | TIMEOUT | OP-07 | CI_VERIFIED | PENDING |
| `seventh-reference-qa:65` | TIMEOUT | OP-10, OP-18 | CI_VERIFIED | PENDING |
| `seventh-reference-qa:101` | TIMEOUT | OP-09, OP-20 | CI_VERIFIED | PENDING |
| `seventh-reference-qa:192` | TIMEOUT | OP-04 | CI_VERIFIED | PENDING |
| `eighth-reference-qa:76` | TIMEOUT | OP-02 | CI_VERIFIED | PENDING |
| `eighth-reference-qa:122` | TIMEOUT | OP-20 | CI_VERIFIED | PENDING |
| `eighth-reference-qa:189` | TIMEOUT | OP-03 | CI_VERIFIED | PENDING |
| `mobile-runtime:100` | FAIL | OP-11 | CI_VERIFIED | PENDING |
| `mobile-runtime:129` | TIMEOUT | OP-11 | CI_VERIFIED | PENDING |
| `mobile-runtime:216` | FAIL | OP-12 | CI_VERIFIED | PENDING |

## C. Actual passing-after evidence on exact final source
- [Original browser run 49003962564](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49003962564): **23/23 original suite tests PASS** (15 original reference cases + 8 mobile cases). Thus **18/18 original failures now have passing named tests**, including their historical IDs. No skips or retries in this four-group original suite.
- Job breakdown: design / third / fourth **5/5**; fifth / sixth / seventh **7/7**; eighth **3/3**; Mobile Runtime **8/8**.
- Current operational Playwright suite **21/21 PASS** on the same exact source SHA. Its real end-to-end SQLite/API assertions are complementary; they are not separately counted as original-case closure.
- Financial and runtime gate job **PASS** on the exact same source: TypeScript, original financial-input and trial-consolidation checks, Arabic feedback, and 28 protected runtime files. This remains focused regression coverage, not full independent production finance approval.
- [Independent artifact SHA/identity verifier 49004226797](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004226797): **SUCCESS**, verified four artifact ZIP SHA-256 checksums and source SHA `7799ed4...`, exactly 18 stable case IDs with passing outcomes, no retries or skips, exactly 23 original suite test outcomes. The verifier explicitly records **0/18 independent CLOSED** and independent signoff **PENDING**.
- Machine-readable proof: [original-18-case-identity-and-artifact-verification, artifact 16629064055](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004226797/artifacts/16629064055). Per-case mapping and original archive SHA values: `qa/browser/ORIGINAL-18-CASE-MATRIX.json` in this evidence branch.
- Original-suite source artifacts: 16628484745 (design/third/fourth), 16629017888 (fifth/sixth/seventh), 16629337957 (eighth), 16628489485 (mobile), and 16629287637 (current operational suite). All uploaded by [49003962564](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49003962564).

## D. Broader browser and acceptance limits
- The previous 17 other spec files were independently run from a closely preceding source in [49003655154](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49003655154): Hybrid/Navigation **32 PASS**, Legacy/CRUD **9 PASS + 2 SKIP requiring unavailable historical private fixtures**, ERP/Invoice **19 PASS** after installing the pinned Playwright Chromium. The earlier failed CI in this workstream was due to missing headless-shell binary, not an asserted product defect.
- **Exact same-source full Playwright completion:** [49004350671](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004350671) SUCCESS. Remaining 17 spec files: Hybrid/Navigation **32 PASS**, ERP/Invoice **19 PASS**, Legacy/CRUD **9 PASS** with **2 explicitly SKIPPED** because private historical fixtures are not available. The prior missing Chromium browser was resolved by installing the lock-compatible Playwright executable; no product source was changed. Artifacts [16629074753](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004350671/artifacts/16629074753), [16629508151](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004350671/artifacts/16629508151), [16629700939](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004350671/artifacts/16629700939).
- **Complete applicable Playwright test accounting across all 26 spec files on one unchanged application/test-source SHA:** original cases **23 PASS**, current operational **21 PASS**, remaining specs **60 PASS**; **104 PASS, 2 SKIP, 0 FAIL**. These are separate files with non-overlapping suites; no skip is included in passing counts.
- [Trace-strengthened evidence verifier 49004720441](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004720441) SUCCESS: all four archive hashes, case IDs, result SHA and required Playwright trace file per original test were independently checked in CI. [Artifact 16630075292](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49004720441/artifacts/16630075292). This verifies trace integrity and technical test results, **not** reviewer acceptance.
- **I18N-001:** `IN_PROGRESS` in official registry; focused Arabic Bidi and dark contrast cases previously passed. Full English LTR acceptance and native Android keyboard IME remain unverified. **ARCH-001:** `IN_PROGRESS`, no architecture refactor or independent acceptance.
- Full browser acceptance cannot count skipped private fixture cases as passed. The original 18 issue is a subset of complete browser/ERP acceptance, not a proxy for production readiness.
- Official registry `docs/production-readiness-audit/docs/audits/DEFECT-REGISTRY.md` at blob `f575aa4dbc4e4d3917f47f59d6bc2f54c21ea560` still records **9/28 CLOSED (32.14%)**; historical browser failures are not separate new permanent defect identifiers. Do not change registry statuses based solely on current technical tests.

## E. Required independent signoff and integration
1. An independent QA reviewer must inspect original failing-before artifacts, all 15 reference rewrites, three mobile rewrites, trace/screenshot evidence and signed source SHA; confirm that superseded design assumptions are no longer approved and the new assertions provide equivalent or stronger coverage for each case, including omitted historical demo behavior.
2. Review Draft PR #18 for unintended runtime/financial changes; reconcile against latest master PR #17 HEAD before selective integration. **Do not merge** automatically.
3. Re-run all applicable browser suites at the integrated candidate SHA if source changes, and separately verify Android native IME and English LTR when these are supported/required. Distinguish private fixture blocks.
4. Only an independent approval can change original cases to `INDEPENDENTLY_ACCEPTED`; there are no automatic declarations of `CLOSED`.

**Decision:** Original browser failure **technical correction 18/18 CI_VERIFIED**; **permanent independent acceptance 0/18 PENDING**; production **NO-GO**.

**Mandatory attribution:** اسم الوكيل: ChatGPT GPT-6 | اسم المحادثة: UNVERIFIED | الدور: BROWSER_FAILURE_CLOSURE_OWNER | المشروع: NASQO-PRO-ERP | فرع التنفيذ: agent/gpt-browser-ui-closure-gpt6-12121902 | فرع الأدلة: evidence/gpt-original-browser-18-20261212 | مصدر المرشح: 7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8 | نطاق التنفيذ: Test-only original 18 coverage plus isolated CI | القبول المستقل: PENDING | المسؤول التالي: Independent QA then PR #17 integration owner | قرار الإنتاج: NO-GO | التاريخ: 12 ديسمبر 2026 Asia/Aden.
