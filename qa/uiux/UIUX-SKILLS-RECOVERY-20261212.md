# NASQO-PRO-ERP — UI/UX Skills Recovery & Read-Only Audit Handoff
Date: 2026-12-12 (Asia/Aden)
Status: RECOVERED_ON_ISOLATED_BRANCH / AUDIT_PARTIAL / PRODUCTION_NO_GO

## Authoritative provenance
- Source branch: `agent/ui-ux-skills`, pinned source commit `21b56246bbfc1c1917dbf3c7e4bbae9768f826e7`.
- Target branch at branching: `fix/financial-production-gates-20261211`, exact SHA `b1a0ee49db25993a79b18cfcde04da79216b1d27`, Draft PR #15.
- Recovery branch: `evidence/uiux-skills-recovery-20261212`.
- Skill recovery commit: `48dae0a81722d9bbfdda1fb1ae20584a94d7c94f`.
- GitHub compare verified one commit ahead, 37 changed files, zero out-of-allowlist files. 36 source files have their original Git blob SHAs; one AGENTS.md appendix was added. No application, financial, runtime or lockfile changed.
- Historical isolated tooling run: https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48601556493 (historical evidence only, not this revision's runtime verification).

## Skill availability (16 distinct names)
| Skill | Committed on evidence branch | Local install | Agent discovery | Runtime verified |
|---|---|---|---|---|
| nasqo-react-ui-quality | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| nasqo-flutter-native-quality | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| nasqo-react-bits-review | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| extract-design | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-core | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-performance | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-react | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-timeline | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-scrolltrigger | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-plugins | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| gsap-utils | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| playwright-cli | YES | NOT TESTED | NOT TESTED | NOT TESTED |
| design-taste-frontend | OPTIONAL_PIN_ONLY | NOT INSTALLED | NOT TESTED | NOT TESTED |
| impeccable | OPTIONAL_PIN_ONLY | NOT INSTALLED | NOT TESTED | NOT TESTED |
| transitions-dev | OPTIONAL_PIN_ONLY | NOT INSTALLED | NOT TESTED | NOT TESTED |
| transitions-polish | OPTIONAL_PIN_ONLY | NOT INSTALLED | NOT TESTED | NOT TESTED |

All 12 committed `SKILL.md` files were fetched on recovery commit and contain front matter. The Playwright skill includes `allowed-tools` metadata: it must be reviewed before agent enablement. Existing upstream licenses and references have been copied by unchanged blob identity. Optional pack sources/licenses are pinned in `docs/ui-ux/source-lock.json`; the installer is stored, not executed. Do not confuse repository skills with installed executable CLIs.

## Existing interface contracts
- `AGENTS.md`: preserve NASQO cards/colors, invoice presentation, financial projections, frozen runtime, keyboard and screen stack behavior.
- `HYBRID_BRIDGE_CONTRACT.md`: SQLite is authoritative, financial actions require service acknowledgment, idempotency, and no fabricated successes.
- `src/hybrid/mobileAdapter.tsx`: FlowStack/Back/IME, inaccessible inactive scenes.
- `src/hybrid/hybrid.css`: WebView 83 fallback, narrow layout, safe-area sizing.
- `tests/home-dashboard.spec.ts`: checked-in RTL and themes at 320/360/412/768, screenshot output, home preferences.
- `tests/hybrid-back-resume.spec.ts`: Back, keyboard and inert scene regression.
- `tests/invoice-onboarding.spec.ts`: form, keyboard and draft behavior.
- `tests/hybrid-viewport.spec.ts`: 320 portrait and 616 landscape. Presence of tests is not proof of pass on current candidate.

## Priority and proposed file-level improvements — NO APP EDITS AUTHORIZED HERE
| Priority | Area | Proposed files | Acceptance |
|---|---|---|---|
| P0 | Deterministic visual baseline | Playwright fixture/test files and `qa/uiux/` snapshots | Same pinned SHA, synthetic SQLite, screenshot manifest, reproducible thresholds |
| P1 | 393/427 responsive, 320/360/412/768 preserved | `tests/home-dashboard.spec.ts`, `tests/hybrid-viewport.spec.ts`, `src/hybrid/hybrid.css` only if a failure is shown | Zero unintended page horizontal overflow; actionable focus |
| P1 | Arabic RTL + English LTR | Existing UI tests, semantic token/source components | Direction/number formatting/labels match supported locale; no mirroring defects |
| P1 | Theme and accessibility | `src/prototype.css`, `src/hybrid/hybrid.css`, tests | Dark/light contrast checks, active focus visibility, correct modal semantics |
| P1 | Reduced motion and Back | `src/hybrid/mobileAdapter.tsx`, `tests/hybrid-back-resume.spec.ts` | One active scene, focus restored, prefers-reduced-motion honored |
| P1 | Home preferences and invoice keyboard | `src/hybrid/serviceAdapter.ts`, Flutter `local_workspace_settings.dart`, corresponding tests | Confirm SQLite persistence; no false acknowledgement, no financial mutations |
| P2 | Runtime responsiveness | Browser Performance traces and Android frame metrics | Report actual measurements; set thresholds only with documented evidence |

## Mandatory planned acceptance matrix
Widths: 320, 360, 393, 412, 427 and 768 pixels.
Locale/direction: Arabic RTL, English LTR.
Themes: light, dark. Motion: normal, reduced.
Exercise Home, preferences, navigation drawer, sales/purchase invoices, item/account selection, stock, reports, loading/empty/error/offline states, IME open and closed, focus, repeated Back.
Capture screenshots and raw assertions; do not automatically update baseline images on failure.
Keep React/WebView and Flutter native test results distinct. Record source SHA, build/app fingerprints, screenshots and workflow artifact IDs.

## Unverified or blocked
- Current visual baseline and live viewport screenshots: NOT TESTED.
- Current local CLI installation and actual agent discovery: NOT TESTED.
- Optional licensed packs: NOT INSTALLED.
- Native Android hardware frame timing: BLOCKED without device.
- On-this-commit TypeScript, Playwright, Flutter, signed-upgrade and financial regressions: NOT TESTED. These must pass before merging; this evidence-only commit does not assert they did.
- Isolated old tooling workflow is scoped to `agent/ui-ux-skills`; it was NOT transplanted because it would not validate the recovery branch and may be misleading.
- Current PR #15 and production source remain untouched. No merge, release, signing or deployment.

## Decisions
- Skill file recovery on isolated branch: PASS.
- Source-license/runtime activation: PARTIAL.
- UI/UX acceptance: NOT TESTED on new candidate.
- Skill integration into development PR: PENDING separate owner review / coordination.
- Production: NO-GO.

Agent: ChatGPT GPT-6
Conversation reference: UNVERIFIED
Responsibility: Independent UI/UX audit and isolated skill recovery
Repository: helalalfqih-sketch/NASQO-PRO-ERP
Branch: evidence/uiux-skills-recovery-20261212
Baseline SHA: b1a0ee49db25993a79b18cfcde04da79216b1d27
Changed files: .agents/skills/**, docs/ui-ux/**, AGENTS.md; this report only
Executed tests: GitHub file/tree comparisons and SKILL.md front matter inspection, no app tests
Unresolved blockers: runtime/agent discovery, visual screenshots, same-candidate regressions, approval for application edits
Next responsible owner: Codex for integration review; independent QA for visual acceptance
Timestamp and timezone: 2026-12-12 Asia/Aden
