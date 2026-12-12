# PR 15 presentation audit and approval record

Record UIUX-19, 2026-12-12. Reviewer Codex in «قسم ترحيب المستخدم». Source [b1a0ee4](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/b1a0ee49db25993a79b18cfcde04da79216b1d27). The [owner directive](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15#issuecomment-7652922343) authorizes design judgment, requires separate approval of a new optimization plan, and keeps confirmed corrections in scope. **Plan submitted for owner review. Approval pending.** This document does not grant approval.

## Recovery

The application baseline lacked .agents/skills and docs/ui-ux. No matching local packs were present in the inspected Codex skill directories. Compared the 36 files at [21b56246](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/21b56246bbfc1c1917dbf3c7e4bbae9768f826e7) with [the separate recovery evidence](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/e86184fbf1f1c0647573029f500c5736cd54e54c) and the restored tree. All 36 Git blobs match, including licenses, original whitespace and line endings. No merge of either source branch, operational assets, runtime lock or automatic workflows. Reproduce with `git diff --exit-code 21b56246 HEAD -- .agents/skills docs/ui-ux/README.md docs/ui-ux/install-optional.mjs docs/ui-ux/source-lock.json docs/ui-ux/installed-sources.json`. Exact upstream revisions, paths, license names and versions are in [source-lock.json](source-lock.json).

Each committed instruction file has the path `.agents/skills/<name>/SKILL.md`. Verification means a distinct readable and pinned instruction file, not automatic plugin registration. Used means applying its guidance during this review. No runtime dependency was installed. Treat allowed-tools entries in Playwright and extract-design as inert metadata.

| Skill | Origin, license and scope | Session use |
|---|---|---|
| nasqo-react-ui-quality | Project 21b56246, React and embedded WebView | Used for the scene, viewport, data and focus audit |
| nasqo-flutter-native-quality | Project 21b56246, native | Used for Bridge, SQLite and Android evidence boundaries |
| nasqo-react-bits-review | Project 21b56246, React only | Used to rule out copying a new component for a Motion preference defect. No React Bits code imported |
| extract-design | Manavarya09/design-extract a6e4414, MIT, web | Available. No site extraction needed |
| playwright-cli | microsoft/playwright-cli 783ef86, Apache-2.0, browser | Available. Tests use the repository Playwright runner |
| gsap-core | greensock/gsap-skills aed9cfd, MIT, web | Available. Preserve existing Motion |
| gsap-react | Same, React | Available. No library migration |
| gsap-timeline | Same, web sequencing | Available. No extra timeline |
| gsap-scrolltrigger | Same, scrolling | Available. Preserve native scroll |
| gsap-performance | Same, web | Reference available. No GSAP runtime |
| gsap-plugins | Same, web | Available. No plugin installation |
| gsap-utils | Same, web | Available. No additional runtime helpers |
| design-taste-frontend | Leonxlnx/taste-skill 952435f, MIT with separate assets, web | Optional reference only. Stop hook removed in the isolated review copy. No assets |
| impeccable | pbakaus/impeccable ea6c368, Apache-2.0 and notices, web | Optional reference only. No CLI invocation |
| transitions-dev | Jakubantalik/transitions.dev f76168e, licensed web motion | Optional reference only, no redistribution |
| transitions-polish | Same revision, licensed motion review | Optional reference only, no redistribution |

The four optional SKILL.md files and license notices were inspected at their exact pins through GitHub. Restricted content is excluded from Git. [Isolated validation](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190) copied the four complete packs temporarily. This session recovered only their documentation and licenses outside discovery paths. The installer validates a 40-digit pin, uses a clean Git environment and disabled hooks, rejects symlinks, hook files, unknown front-matter hooks, tool grants and existing destinations, and stages a non-overwriting copy. It does not authorize executing downloaded code. No upstream scripts ran here. No full optional pack installed persistently.

| Optional source path | Git blob |
|---|---|
| design-taste-frontend / skills/taste-skill/SKILL.md | `7dc7a9fed097364515581a28ec45ef955620eede` |
| design-taste-frontend / LICENSE | `48a2f6640b81ff8eca9ce7f6a96337692713ef5b` |
| impeccable / .agents/skills/impeccable/SKILL.md | `082a05163636913a90babf6d3570075bcb0431a7` |
| impeccable / LICENSE | `bb3f6d23b1f8025514a62a12b51b47d73e3c9aa9` |
| impeccable / NOTICE.md | `b3b0b36f8cacff90fe8fab2c9a17c69b0365cea6` |
| transitions-dev / skills/transitions-dev/SKILL.md | `650b091faf0a6bfc4ee7d9736161a17778d55107` |
| transitions-dev / skills/transitions-dev/LICENSE.txt | `4ad9539de645f33dfdeed6aa6ed06e1e803ac6ed` |
| transitions-polish / skills/transitions-polish/SKILL.md | `37b53a464edfab6bf4a04bf1af6186227f512101` |
| transitions-polish / skills/transitions-polish/LICENSE.txt | `4ad9539de645f33dfdeed6aa6ed06e1e803ac6ed` |

## Observed baseline

Rehashed 24 home screenshots, two form screenshots and eight critical surfaces from [16622010662](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985894190/artifacts/16622010662) and [16622240266](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48986060120/artifacts/16622240266). No differences to the operational source at b1a0ee4. Arabic RTL, 320, 360, 393, 412, 427, 768px, both color schemes and both motion settings on Home. Form and critical-path widths are individually recorded in the manifests. One active screen and no root horizontal overflow did not prove transition correctness.

[427×952 dark Arabic RTL](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48984638548/artifacts/16620114824), Chrome 158.0.8127.88, reduced motion confirmed. KPI detail left 163.28, right 590.28, width 427. FlowStack translates an entering screen by its width and animates to zero in 240 ms. A separate 260 ms animation was visible in the trace, consistent with bottom transitions. The trace alone does not identify the translated element. Root width remained 427. [Hybrid verified Back](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48985159708) was 9/9. [Android 36 validation rejection](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48983108359/artifacts/16620951170) repeated the same fiscal message inline and over Save, with an ISO date wrapping mid-token. Tests must keep both rejection and retained input checks.

Typography and hierarchy were sampled on the narrow dark home, purchase editor and detail. The heading can truncate a long company name, compact muted dates and purple totals on a dark panel need contrast checks. Home uses semantic tokens and the editor has independent theme overrides. Keyboard controls and picker behavior need behavioral testing beyond screenshots. English is not an available workspace language in the current BusinessProfile. An English browser locale is a fallback test, not translated LTR acceptance. The bilingual invoice has an LTR merchant region. Native UI and IME claims require device checks. The earlier Debug sample saw 89 janky frames of 187 in trading on API 30. Host 100k snapshot 12,740,863 bytes. Neither measurement constitutes a physical-device Profile result.

## Proposed optimization plan, pending approval

| Priority | Files | Action and measurable contract |
|---|---|---|
| P1 | src/components/SmartHome.tsx, src/prototype.css | Review header truncation, KPI contrast and numeric hierarchy. Keep 4 KPIs, 4–6 actions, at most 8 modules, 5 alerts, 5 recents and saved layouts. No sideways page overflow. Minimum 44px touch area and 4.5 to 1 normal text contrast |
| P1 | src/Prototype.tsx, src/components/OutlinedAmountField.tsx | Extract repeated detail and feedback surfaces. Check directional isolation of identifiers, dates and signed amounts. Keep every amount, scope, retained draft and source record unchanged |
| P1 | src/hybrid/mobileAdapter.tsx, src/hybrid/hybrid.css | Check visible focus and restored focus after nested dialogs and rapid Back. One interactive scene, no hidden focus. No competing motion library |
| P1 | src/utils/businessSetup.ts, localized message catalog and existing locale settings | Specify opt-in English LTR including storage compatibility before offering it. No simulated locale. Keep Arabic defaults and existing RTL navigation |
| P2 | flutter_app/lib/hybrid/hybrid_react_preview_screen.dart, flutter_app/lib/services/local_database.dart | Profile bridge snapshot memory and paged reads independently of React. Measure 10k, 50k, 100k, API 30/36 and physical Profile, compare row and journal hashes before accepting changes |

Confirmed reduced-motion, financial input and receipt rejection defects are tracked separately as existing corrective work. For plan acceptance, run RTL and supported LTR, light/dark, normal/reduced, enlarged text, touch and keyboard at 320/360/393/427, plus 412 and tablet. Check actual viewport, accessibility tree, focus, all critical routes, form errors, empty/loading/offline states, process restart, immutable ledger hashes, navigation and Android IME. Capture real screenshots and browser frame metrics. Review intentional differences before replacing any baseline. Reject changes that introduce missing records or unbalanced postings.
