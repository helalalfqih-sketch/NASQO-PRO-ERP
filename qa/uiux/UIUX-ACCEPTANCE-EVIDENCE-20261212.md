# NASQO-PRO-ERP — UI/UX Isolated Integration and Visual Evidence, 12 Dec 2026

## 0. Evidence scope / الحكم
- Status: **PARTIAL — SKILL RECOVERY PASS, ISOLATED TOOLING PASS, SCOPED BROWSER BASELINE PASS; FULL UI/UX AND PRODUCTION NO-GO**.
- Application baseline: `b1a0ee49db25993a79b18cfcde04da79216b1d27` on `fix/financial-production-gates-20261211` (PR #15; Draft).
- Evidence branch: `evidence/uiux-skills-recovery-20261212` (PR #16; Draft), before this report `667f827fda6397aa0904f2cbab48ab16e731ff87`.
- Current project defects: official registry `315911d16bd1bdcf028e52df7b849c7f805d35a5` reports **9 CLOSED / 28**, not 28 fully accepted. Further 19 identifiers require separate decisions.
- Only approved development guidance and synthetic QA test/workflow files were changed. No modifications to `src/`, `server/`, `flutter_app/`, dependencies, financial data or runtime locks.

## 1. Selective recovery and skills
Upstream `agent/ui-ux-skills` at `21b56246bbfc1c1917dbf3c7e4bbae9768f826e7`. The recovery `48dae0a81722d9bbfdda1fb1ae20584a94d7c94f` copied 36 development-tooling files while preserving source Git blob hashes. Current `AGENTS.md` was appended, never overwritten.

The 12 committed skill directories and SKILL.md files are present:
`nasqo-react-ui-quality`, `nasqo-flutter-native-quality`, `nasqo-react-bits-review`, `extract-design`, `gsap-core`, `gsap-performance`, `gsap-react`, `gsap-timeline`, `gsap-scrolltrigger`, `gsap-plugins`, `gsap-utils`, `playwright-cli`.

The four optional pinned skills `design-taste-frontend`, `impeccable`, `transitions-dev`, `transitions-polish` were **copied and validated in disposable CI directories** using `node docs/ui-ux/install-optional.mjs --all --validate-only`. They were not committed as redistributed packs, persistently installed, or advertised as discovered by Codex.

Current live tooling verification: [run 48985027789](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985027789) and [run 48985894190](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190). Both tooling jobs **SUCCESS**; pinned Designlang `13.4.1`, Impeccable `4.13.1`, Playwright CLI `0.1.25` and Chromium synthetic-page smoke ran in temporary CI contexts. **Agent skill discovery inside the primary Codex session is still NOT TESTED**, and no third-party auto-hooks were enabled.

## 2. Actual browser evidence and SHA-256 checks
| Scope | Run/commit | Raw result | Artifact/digest |
|---|---|---|---|
| Home visual matrix + preferences/invoice | [48985894190](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190), `46dd04c5460f66c9855145add846df15d8693516` | **2/2 PASS**, Playwright exit 0, 28 protected runtime files PASS | [16622010662](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190/artifacts/16622010662), ZIP SHA-256 `0b7123ce1fb69693edc0a310086d4680aee48dceb576c27c5130f1fed2bfa4af` |
| Critical surfaces (drawer/purchase/accounts/inventory/reports/offline) | [48986060120](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48986060120), `667f827fda6397aa0904f2cbab48ab16e731ff87` | **1/1 PASS**, synthetic SQLite | [16622240266](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48986060120/artifacts/16622240266), ZIP SHA-256 `b67f77cff65cf9fcc80bafef67634cd7dada326efe7e7709e2bddfd6b2c7f756` |

Both ZIPs were downloaded and independently checked: **34 PNG SHA-256 hashes matched the manifests (24 Home + 2 forms + 8 additional screens)**.
The 24 Home observations all report `direction=rtl`, one current interactive scene, and `scrollWidth <= clientWidth`. All eight additional screenshots report document width equal to 427px and `prefers-reduced-motion: reduce`. The forms test also verifies user preference persistence, resumed draft and unchanged SQLite ledger. Screenshots were sampled for visual review, but not adopted as golden images for perceptual diff acceptance.

Browser matrix: Home at **320, 360, 393, 412, 427 and 768px**, light/dark, normal/reduced motion, Arabic RTL; **24 combinations**. Separate form screenshots at 427/393px and eight 427px critical surfaces.

## 3. Harness failure / correction trace
- [48985287012](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985287012) failed: the newly created navigation test tried to click a Home module behind an intentionally resumed purchase draft after page reload. Root cause: **bad test sequencing**, not demonstrated application defect. Modified test to confirm the draft resumes and inspect other screens in a separate synthetic browser context.
- [48985731598](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985731598): corrected test **PASS**.
- Browser imagery additionally exposed sampling during a navigation transition; the evidence test now waits for the existing transition to settle and asserts no document overflow. [48986060120](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48986060120) **PASS**.
- The first Home screenshot was captured before committed financial projection readiness, so the visual harness gained an explicit `home-freshness` wait. [48985894190](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190) **PASS**.
No assertion was disabled to conceal a production defect. Application code remained untouched.

## 4. Independent comparison against Codex production-readiness report
Official [permanent registry](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/315911d16bd1bdcf028e52df7b849c7f805d35a5/docs/audits/DEFECT-REGISTRY.md) declares **9/28 CLOSED**, **19 not closed**. On application SHA `b1a0ee4`, the three mandatory CI streams [financial](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630435), [Web](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630474), and [Flutter/Android](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630478) succeeded. The Android Home jobs API 30 and 36 succeeded on the tested debug APK. This is **not** a re-run on PR #16's test-only commits.

The full-browser suite has **18 known remaining failures** (4 failed assertions + 14 timeouts), 63 passes and 2 skips, with zero newly introduced failures in the recorded candidate comparison. They remain open; the isolated UI/UX tests do not close them. UI-RECEIPT-01 remains OPEN. The 5/5 historical signed upgrade matrix at `b915dae` does not accept the current candidate.

## 5. Remaining UI/UX acceptance
| Gate | Status on actual evidence | Next action |
|---|---|---|
| Committed 12 skills + source-lock and license preservation | PASS | Codex review of scoped integration PR #16 |
| Optional four packs — isolated pinned copy | PASS (temporary only) | Review license/asset use, agent discovery in authorized session |
| CLI Designlang / Impeccable / Playwright + Chromium | PASS (isolated CI) | No need to add runtime dependencies |
| Home Arabic RTL at 6 widths x 2 themes x 2 motion settings | PASS in visual rendering/overflow scope | Structured perceptual comparison and more complex interactions |
| Preferences and invoice draft, nonposting | PASS in browser/synthetic DB scope | Recheck native equivalent at full IME configurations |
| Eight additional surfaces at 427px | PASS in browser smoke scope | Per-screen keyboard/focus/accessibility matrix |
| English LTR visual and translation contract | NOT TESTED | Verify whether English is actually supported before acceptance |
| Reduced-motion animation semantics | PARTIAL | Merely setting media flag is not a measurement of all running animations |
| Accessibility contrast, focus, screen reader semantics | PARTIAL | WCAG checks with keyboard/ARIA and manual contrast evaluation |
| 18 remaining full browser failures | OPEN | Codex root-cause and invariant-preserving repair |
| Android/Flutter full UI/UX, real keyboard and physical hardware | PARTIAL/BLOCKED | Emulator-specific interactions, real device Profile metrics |
| Financial complete production acceptance | PARTIAL | Independent review; no financial write from UIUX branch |
| Current signed in-place upgrade | BLOCKED | Separate owner authorization and evidence |

### Suggested priority
P0: isolate and clear 18 pre-existing browser failures; verify no untested financial workflow was masked by the UI tests. P1: use UIUX skills to build a genuine accessibility + RTL/LTR + IME + reduced-motion matrix. P1: close Android receipt visual concern from official registry. P2: measure frame timing, paint and memory on profile builds and real hardware.

## 6. No-merge safeguards and ownership
- PR #16 is **Draft** and targets `fix/financial-production-gates-20261211`, not `main`. Codex remains primary writer of PR #15; independent evidence branch is separate.
- Any eventual integration requires Codex to verify fresh PR #15 HEAD and inspect the allowlisted diff, source licenses, CI, and unrelated financial corrections. This report grants no permission to merge automatically.
- Do not conflate a file present in GitHub with agent runtime discovery. Do not use React Bits/GSAP web dependencies in native Flutter or weaken financial guarantees to improve appearance.
- No production data, private backups, release signing, Play publication or deployment were accessed or modified.

## 7. Attribution
Agent: ChatGPT — GPT-6
Conversation reference: UNVERIFIED
Responsibility: Independent UI/UX tooling, visual QA and evidence integration
Repository: helalalfqih-sketch/NASQO-PRO-ERP
Branch: evidence/uiux-skills-recovery-20261212 / Draft PR #16
Baseline SHA: b1a0ee49db25993a79b18cfcde04da79216b1d27
Final HEAD before report: 667f827fda6397aa0904f2cbab48ab16e731ff87
Changed files: 36 pinned skill files, AGENTS.md appendix, dev-only QA docs, Playwright test specs and isolated CI workflows
Executed tests: isolated GitHub jobs 48985027789, 48985894190, 48985731598, 48986060120; file SHA-256 manifest verification in local container
Evidence references: workflow/artifact URLs above; registry 315911d; PR #16
Unresolved blockers: Codex agent discovery, LTR, full Android/IME/accessibility, 18 browser failures, physical profiling, current signed upgrade
Next responsible owner: Codex for development-branch review; independent QA for scoped acceptance
Timestamp and timezone: 2026-12-12 Asia/Aden


## 8. Independent UI427 strict-profile finding — **OPEN / FAIL**

A separate authorized independent review was published on PR #15: [UI427-20261212](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15#issuecomment-7653253050), evidence source `b1a0ee49db25993a79b18cfcde04da79216b1d27`.

- Actual **427×952, ar-YE/RTL, dark, prefers-reduced-motion=true**: [Web run 48984638548](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48984638548) **1/2 PASS, 1/2 FAIL**. The blocked assertion reported a KPI-detail transition lasting **260 ms** with the element at `x=163.2799`, `right=590.2799` against the required boundary `<=428` during motion. This is evidence of transient animated overflow, not proof of persistent page scrolling overflow.
- [Hybrid Back strict-profile run 48985159708](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985159708): **9/9 PASS** after fixing test media emulation, original assertions retained.
- Protected SQLite table fingerprints: **10/10 unchanged**, as recorded by the independent reviewer.
- Evidence branch is `evidence/independent-ui427-b1a0ee4-20261212`; an authorized Codex owner is already tasked with the production fix. **Do not duplicate or overwrite this work.**
- Our own scoped 427×900 Home screenshots and steady-state page widths do not exercise the strict **427×952 KPI-detail animation**, and must not be used to mark ARCH-001 or reduced-motion acceptance PASS.

**Correct acceptance status:** STATIC RESPONSIVE RTL BASELINE = scoped PASS; **STRICT 427×952 REDUCED-MOTION UI = FAIL** pending fix and independent verification. Root cause should be investigated in the actual FlowStack/Home detail animation and reduced-motion policy; do not disable financial guards or weaken the geometric assertion. This finding takes precedence over any broad summary implying all 427px combinations are accepted.
