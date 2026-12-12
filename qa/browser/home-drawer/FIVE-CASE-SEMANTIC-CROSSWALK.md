# HOME & DRAWER — independent semantic crosswalk (five original IDs)

Original `143820c42d76c07ad4543cadb0ade0a5d5e2b0b4`; replacement `7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8`; actual app candidate `a2c9a7d43b9ad9ad25207ec991d8ebc324734f97` (PR #30). Test-only branch `agent/gpt-browser-home-contracts-20261212-2215`.

## Authority
- AGENTS.md first section (owner direction 2026-11-28) and docs/ERP-HOME-ACCEPTANCE.md: explicit fixed operational Home supersession.
- [UIUX-AUTONOMY-20261212](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15#issuecomment-7652922343) explicitly cancels legacy visual layout/color/order constraints, but preserves legitimate business behavior. This is not proof of retirement of individual original activation/help/cloud destinations. Current instructions require actual capabilities and no fake success.
- The four reference spec files, helper, AGENTS and Home acceptance docs are byte-identical at replacement and current application revisions. No shared test file or source changed by this QA branch.

## Results
[Same-source integrated CI](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49012576224): original groups 5/5, 7/7, 11/11; operational 21/21; ERP/invoice group 19/19 including all listed Home dashboard tests. All five replacement names PASS. This is not independent semantic closure.

[First supplemental run 49015029504](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49015029504): 0/6 PASS, 6/6 FAIL; actual click interactions did not open drawer (five) or invoice (one). [Raw failure screenshots and traces](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49015029504/artifacts/16634456014); artifact SHA-256 788d421b6b014b991b873f751410faf06d0141c4efb1d7692abed58c7e014a94. Later assertions NOT_TESTED. Changed only test interaction to tap, matching current reference suite; recorded explicit visual supersession instead of requiring legacy pixel layout; retained unresolved functional gate.

[Second supplemental run 49015333678](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49015333678): completed / failure. QA SHA `af959c364a94c743a5e9e120bca73695c17df225`. Do not infer new PASS before final raw evidence. 

2026-12-12T19:19:20.0405708Z [1/6] tests/home-drawer-semantic-acceptance.spec.ts:84:1 › design-qa:8 — supplemental primary account, purchase, currency and local settings flow

2026-12-12T19:21:24.9755321Z   1) tests/home-drawer-semantic-acceptance.spec.ts:84:1 › design-qa:8 — supplemental primary account, purchase, currency and local settings flow 

2026-12-12T19:21:24.9756045Z     Test timeout of 120000ms exceeded.

2026-12-12T19:21:24.9756406Z     Error: locator.tap: Test timeout of 120000ms exceeded.

2026-12-12T19:21:25.3302472Z [2/6] tests/home-drawer-semantic-acceptance.spec.ts:142:1 › fifth-reference-qa:31 — owner approved fixed Home and secondary shop/account group

2026-12-12T19:23:25.9902249Z   2) tests/home-drawer-semantic-acceptance.spec.ts:142:1 › fifth-reference-qa:31 — owner approved fixed Home and secondary shop/account group 

2026-12-12T19:23:25.9910072Z     Test timeout of 120000ms exceeded.

2026-12-12T19:23:25.9910481Z     Error: locator.tap: Test timeout of 120000ms exceeded.

2026-12-12T19:23:26.3381286Z [3/6] tests/home-drawer-semantic-acceptance.spec.ts:188:1 › fifth-reference-qa:85 — current drawer geometry, dismissal, scroll, WhatsApp and warehouses

2026-12-12T19:23:28.5895261Z   3) tests/home-drawer-semantic-acceptance.spec.ts:188:1 › fifth-reference-qa:85 — current drawer geometry, dismissal, scroll, WhatsApp and warehouses 

2026-12-12T19:23:28.5895785Z     Error: expect(received).toBeCloseTo(expected, precision)

2026-12-12T19:23:28.5895989Z     Expected: 393

2026-12-12T19:23:28.5896169Z     Received: 680

2026-12-12T19:23:28.9355359Z [4/6] tests/home-drawer-semantic-acceptance.spec.ts:218:1 › sixth-reference-qa:81 — real lower account destinations and explicit import cancellation

2026-12-12T19:23:31.7682678Z   4) tests/home-drawer-semantic-acceptance.spec.ts:218:1 › sixth-reference-qa:81 — real lower account destinations and explicit import cancellation 

2026-12-12T19:23:31.7693517Z     Error: locator.tap: Error: strict mode violation: getByTestId('account-groups-modal').getByRole('button', { name: 'إغلاق', exact: true }) resolved to 2 elements:

2026-12-12T19:23:32.1158209Z [5/6] tests/home-drawer-semantic-acceptance.spec.ts:238:1 › seventh-reference-qa:65 — real backup/settings help, cancellation and export evidence

2026-12-12T19:23:35.5752161Z   5) tests/home-drawer-semantic-acceptance.spec.ts:238:1 › seventh-reference-qa:65 — real backup/settings help, cancellation and export evidence 

2026-12-12T19:23:35.5752915Z     Error: expect(received).toEqual(expected) // deep equality

2026-12-12T19:23:35.9230578Z [6/6] tests/home-drawer-semantic-acceptance.spec.ts:262:1 › unresolved original drawer assertions — explicit owner disposition gate

2026-12-12T19:23:38.1680097Z   6) tests/home-drawer-semantic-acceptance.spec.ts:262:1 › unresolved original drawer assertions — explicit owner disposition gate 

2026-12-12T19:23:38.1680962Z     Error: original activation/about/photo/Telegram controls lacking exact drawer evidence or approved disposition

2026-12-12T19:23:38.2262759Z   6 failed

2026-12-12T19:23:38.2263751Z     tests/home-drawer-semantic-acceptance.spec.ts:84:1 › design-qa:8 — supplemental primary account, purchase, currency and local settings flow 

2026-12-12T19:23:38.2264661Z     tests/home-drawer-semantic-acceptance.spec.ts:142:1 › fifth-reference-qa:31 — owner approved fixed Home and secondary shop/account group 

2026-12-12T19:23:38.2265336Z     tests/home-drawer-semantic-acceptance.spec.ts:188:1 › fifth-reference-qa:85 — current drawer geometry, dismissal, scroll, WhatsApp and warehouses 

2026-12-12T19:23:38.2266013Z     tests/home-drawer-semantic-acceptance.spec.ts:218:1 › sixth-reference-qa:81 — real lower account destinations and explicit import cancellation 

2026-12-12T19:23:38.2266865Z     tests/home-drawer-semantic-acceptance.spec.ts:238:1 › seventh-reference-qa:65 — real backup/settings help, cancellation and export evidence 

2026-12-12T19:23:38.2267677Z     tests/home-drawer-semantic-acceptance.spec.ts:262:1 › unresolved original drawer assertions — explicit owner disposition gate 

## Five-case assertion crosswalk

### design-qa:8
- Original: Actual home at 393x852; statement picker cancel; drawer/WhatsApp/activation verification; purchases menu, daily period, vendor message, supplier voucher cancel/export cancel; compact account and currency/extended account; WhatsApp edit/save; no console errors.
- Replacement: OP01+OP05+OP10: fixed home counts/warehouse persistence, invoice picker, settings/backup cancel.
- Executed evidence: Exact-source replacement PASS, 49012576224 original-1; home-dashboard and operational 21/21 PASS.
- Approved supersession: Preview frame/chrome and simulated keyboard dock; dense Home/add FAB design: AGENTS 2026-11-28 and UIUX-AUTONOMY. Current real settings replace mock credentials/save; not a claim that original external password/activation behavior is supported.
- Remaining: Activation route/check unavailable in inspected current drawer/Prototype; no explicit functional retirement approval found. Supplier message action and original full sequence still need explicit scoped evidence. New supplemental case covers statement, compact/extended forms, supplier and currency, voucher/export, unsaved WhatsApp settings; final result below.
- Decision: PARTIAL_NOT_INDEPENDENTLY_ACCEPTED

### fifth-reference-qa:31
- Original: Nine actions/eight old account cards and ordered shapes/color/geometry, invoice cancel, shop opens/Back, no errors or external requests.
- Replacement: OP01 fixed Home counts and purchase amount, real warehouses.
- Executed evidence: Exact-source replacement PASS, original-2; home-dashboard real fixed sections, five forms, all eight modules, More, RTL/card-style and persistence, 19/19 job.
- Approved supersession: AGENTS 2026-11-28 explicitly replaces dense Home with 4 KPIs, 4–6 quick actions, ≤8 modules, ≤5 alerts/recent; UIUX-AUTONOMY supersedes exact card order/layout/colors. Secondary actions belong in More.
- Remaining: Explicit reachability of relocated former actions, account group 'المحل' and return navigation require the supplemental test result. Do not infer from counts or names.
- Decision: PARTIAL_PENDING_INDEPENDENT_REVIEW

### fifth-reference-qa:85
- Original: First nine drawer rows and brand; right-aligned drawer below header at old ratio; backdrop close; local WhatsApp/Back; scroll under fixed header to warehouse; no errors/external requests.
- Replacement: OP10 drawer branding/last action/settings cancellation + OP19 WhatsApp unsaved field/focus/Back/no external requests.
- Executed evidence: Exact-source replacement PASS; operational OP01 warehouse persistence + OP10/19 PASS.
- Approved supersession: Exact first-nine ordering and fixed pixel ratio superseded by UIUX-AUTONOMY menu/navigation redesign; fixed-header scrolling and actual reachability still matter.
- Remaining: Old direct language/notifications/SMS/reports row order not required. Notifications/reports are Home header/footer and settings; SMS capability not independently evidenced. Supplemental drawer dismissal, actual scroll and warehouse navigation pending/see execution.
- Decision: PARTIAL_NOT_INDEPENDENTLY_ACCEPTED

### sixth-reference-qa:81
- Original: Single scrolled drawer with fixed toolbar; warehouses/accounts/currencies/import; backup/cloud/photo/help sections; explicit activation reachable; local preview actions must not open files/download/network.
- Replacement: OP10 settings and backup cancel, last drawer action reachability.
- Executed evidence: Exact-source replacement PASS, original-2; OP10 PASS. Source confirms actual account and currency managers and explicit import file picker.
- Approved supersession: Exact legacy group order/layout superseded by UIUX-AUTONOMY. Explicit user-initiated real import and restore are permitted by newer SQLite production/CRUD directives; opening drawer or cancellation must not mutate data. Not authorization for automated selection, restore or network.
- Remaining: Activation, old cloud/photo routes and unsupported local responses need explicit approved disposition. Supplemental tests inspect lower actions and cancel chooser without selecting data.
- Decision: PARTIAL_NOT_INDEPENDENTLY_ACCEPTED

### seventh-reference-qa:65
- Original: Scroll backup and About states; Telegram/photo/Drive/contact/update local-only feedback; no file/download/network side effects; old About links/values reachable.
- Replacement: OP10 backup cancel and OP18 explicit synthetic backup export, checksum/ledger/journal/numbering verification.
- Executed evidence: Exact-source replacement PASS; 21/21 operational browser including real backup controls. Settings database tab and FAQ replace backup/help entries in inspected source.
- Approved supersession: Actual authorized local backup/export replaces demonstrative no-file save; changed menu geometry/placement approved. Explicit local save is not an unintended side effect.
- Remaining: No explicit retirement of Telegram/photo/contact/update/About/terms/privacy controls found; FAQ is not all About behavior. Do not open real external providers or re-add fake placeholders. Supplemental cancel/FAQ/download evidence pending/see execution.
- Decision: PARTIAL_NOT_INDEPENDENTLY_ACCEPTED

## Independent acceptance request
Review this matrix, raw screenshots/traces and exact app SHA. Decide the unresolved activation/SMS/backup/cloud/photo/About/support contracts explicitly. Keep legitimate functions reachable and verify no unintended side effects, or record an owner-approved retirement/replacement; never resurrect a fake preview solely to satisfy an obsolete label. No self-certified acceptance; 0/5 independently accepted in this QA handoff. No main merge, signing, publication or production data changes. 

Agent: ChatGPT GPT-6.2; Conversation UNVERIFIED; role HOME_AND_NAVIGATION_ACCEPTANCE_OWNER; 2026-12-12 Asia/Aden.

## Final supplemental evidence classification
Second run completed: **0/6 PASS, 6/6 FAIL** (five assigned cases plus one residual gate). [Screenshots, traces and raw logs](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49015333678/artifacts/16634397150). SHA-256: `4118d8ed62c21791a42a7d2d4e68832f08ed7a442bca2180ad672dec147c4f1a`.

- **design-qa:8** — Home, extended tools, statement picker, compact-account cancel and purchases menu open/close reached. Timeout on legacy daily-period button 'يومي'; later supplier/currency/export/WhatsApp steps NOT_TESTED. Next: Map current date-range filter to original daily semantics; execute remaining flow.
- **fifth-reference-qa:31** — Fixed Home counts/order/RTL, invoice open/cancel, quick sheet, eight relocated actions in viewport, and header search picker open/cancel reached. Timeout locating shop account group 'المحل' in synthetic fixture. Next: Verify current account-group fixture and actual shop navigation/Back; no assumption of product defect.
- **fifth-reference-qa:85** — Drawer opened and brand/width checks reached. Right-edge sample expected 393, observed 680; opening-animation sampling is a possible harness issue, not proven clipping. Next: Recheck stable geometry after animation, backdrop dismissal, scrolling and lower destination navigation.
- **sixth-reference-qa:81** — Lower account/currency/import/logout destinations reached; account groups modal opened. Strict locator matched two 'إغلاق' buttons; later currency/import cancellation NOT_TESTED. Next: Use unambiguous accessible close target; rerun currency and explicit import-cancel checks.
- **seventh-reference-qa:65** — Database settings, backup name/cancel, FAQ and unchanged SQLite snapshot reached. Network observer caught blocked fonts.googleapis.com request; download portion NOT_TESTED in supplemental run. Next: Distinguish startup/static font attempt from action-phase requests; keep network and data integrity assertions. Verify backup export and About contract.
- **residual-gate** — 13 exact legacy labels absent from rendered drawer: activation, Telegram backup, Drive photo backup/restore, share photo folder, YouTube help, terms, privacy, contact, update, share app, About, rate app. This is not proof that all 13 capabilities are absent everywhere or required today. SQLite snapshot remained unchanged. Next: Owner-approved per-function relocation, retirement or real supported successor required; do not restore fake preview functionality.

Only the original visual/layout requirements covered by explicit owner authority are superseded. The two supplemental runs did not achieve semantic closure. **0/5 independently accepted; no production approval.** No product defect inferred from timeout, ambiguous selector, or transient geometry alone. Next owner: Home/navigation implementation and QA harness owner, followed by independent browser acceptance reviewer.
