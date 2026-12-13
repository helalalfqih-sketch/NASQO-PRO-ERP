# Mobile Prototype Agent Guide

## Mandatory ERP contract-first skills (owner direction — 13 December 2026)

Before adding, changing or removing a business operation, use [the ERP reference and acceptance pack](docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md) and read the applicable project skills:

- `.agents/skills/nasqo-erp-domain-contract/SKILL.md` — validate customer need, authoritative business semantics, existing entry points, expected persisted effects and independent financial oracle before implementation.
- `.agents/skills/nasqo-runtime-reliability/SKILL.md` — reproduce and measure hangs, slow actions, modal lifecycle and scaling defects before correcting them.
- `.agents/skills/nasqo-full-product-acceptance/SKILL.md` — enumerate every supported route/action, test actual behavior on Web and Android separately, reconcile evidence and independently decide acceptance.

These project-authored skills complement the existing presentation and Playwright skills, not replace the approved architecture or posting contracts. Each feature needs a traceable contract, an authoritative implementation path and executable acceptance. New unsupported or duplicate features must not be added by assumption. Existing authorized defect corrections continue. Start the existing-app sweep with the item creation entry-point conflict (#50), UI freeze (#52), and backup/restore simplification (#51); execute the comprehensive acceptance inventory (#53). Route every ordinary Add item action to the approved catalog workflow, with explicit stock posting/opening stock kept distinct. Preserve existing data, accounting and security protections; do not treat documentation or skill creation as a completed correction.

## ERP Framework 360 — canonical role routing

Use [the ten-role skill router](docs/erp-governance/FRAMEWORK-360.md) for all affected business operations and quality work. The [skill registry](docs/erp-governance/skill-registry.json) preserves the three existing contract/reliability/full-acceptance skills and adds focused accounting, inventory, invoice, usability, database, compatibility and release skills. Read the applicable files before changing domain behavior. The initial contract seed is not full-app acceptance; run actual Web and Android checks and obtain independent acceptance. This routing complements the preceding approved guidance and grants no new release or production permissions.

### Required explicit load for AUDIT-01–06 and ERP engineering agents

Repository `.agents/skills/**/SKILL.md` files are project instructions, **not proof that a given AI provider auto-discovers them**. Before taking on a task that changes or validates ERP business behavior, verify the current repository HEAD and task owner, then read this root `AGENTS.md` plus each applicable skill's **complete** `SKILL.md` text. Use `docs/erp-governance/SKILL-ACTIVATION-MATRIX.json` to select canonical roles; use no competing PR #58 skill-directory aliases. Where automatic discovery is not explicitly documented and verified for the active agent/runtime, use the repository loader:

- `python3 scripts/activate-erp-skills.py --agent AUDIT-01 --format text` for domain/UX architecture review.
- `python3 scripts/activate-erp-skills.py --agent AUDIT-02 --platform web --format text` for React UX (switch to `--platform android` to load native quality guidance).
- `python3 scripts/activate-erp-skills.py --agent AUDIT-03 --format text` for accounting, inventory and invoice contracts.
- `python3 scripts/activate-erp-skills.py --agent AUDIT-04 --format text` for database, migration and backup/restore.
- `python3 scripts/activate-erp-skills.py --agent AUDIT-05 --format text` for runtime, Android and full product QA.
- `python3 scripts/activate-erp-skills.py --agent AUDIT-06 --format text` for consolidated release and cross-domain acceptance.

The loader prints the **full source instructions**, their resolved paths and hashes; a JSON receipt is **not** the instructions themselves. If Python or this repository loader is not available in an agent environment, explicitly open the paths listed in the registry in order and record the loaded file SHA256. Other relevant skills must be included when the operation crosses domains. Loading instructions does **not** mean the agent followed them or that product tests passed. Separate audit, plan, implementation and independent validation; retain original accounting, Web/Android, migration and release gates. No automatic merge/sign/publish or production database access follows from skill selection.

## Global commercial product mandate (owner direction — 13 December 2026)

NASQO PRO ERP is a real commercial ERP product intended for international growth and Google Play distribution, not a disposable prototype or personal experiment. The owner's controlling product direction is [PRODUCT-GLOBAL-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/54).

- Deliver real supported customer workflows, durable data, accurate accounting, responsive Arabic-first and accessible interfaces, and dependable offline operation. Do not substitute simulations, fake success or invented values for supported production features. Historical prototype wording is not authority to simulate a supported production operation; retain honest boundaries for unsupported features and all existing financial/security contracts.
- Design for measured scalability and maintainable module boundaries, bounded UI rendering, indexed/paginated reads and bounded transport. Preserve the unified React interface, SQLite and offline-first behavior; treat speculative cloud or database replacement, role expansion and new commercial infrastructure as separate reviewed proposals. Keep Web/server and Android/Flutter implementation and acceptance distinct.
- Plan expansion by supported locales, RTL/LTR, currencies, precision, time zones, dates, units, tax and document requirements. Verify market-specific requirements before claiming compliance. Do not claim unsupported languages, countries, currencies or accounting standards.
- Apply [CAT-PRICE-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/50), [UX-SIMPLICITY-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/51), and [UI-FREEZE-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/52). Purchase/sale catalog defaults are editable and distinct from actual inventory cost. Ordinary backups are default with no mandatory recovery key or encryption; optional encrypted formats and required data-replacement safety remain protected. Fix actual freezes and unnecessary complexity without weakening financial or security checks.
- [QA-FULL-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/53) is mandatory: enumerate every supported route/action, execute actual required tests on one reconciled immutable candidate, resolve known unaccepted product defects, preserve all original audit gates, and obtain independent acceptance. No hidden skips, invented benchmarks or unsupported global-readiness claims. The target is zero known unaccepted defects, not a promise of bug-free software.
- Verify current applicable official Google Play policies before any planned submission: app identity/signing, compatibility, versioning, applicable testing, privacy/Data safety, permissions and billing requirements. Prepare truthful listing/support materials, rollout and rollback evidence. No signing, submission, deployment or publication without separate explicit authorization.
- Sustainable revenue is a product objective, not a guaranteed outcome. Prepare evidence-based commercial roadmap, costs and pricing alternatives. No unapproved monetization, advertisements, paywalls, subscriptions or payment/account changes. Preserve customer data access and export/recovery.
- Use one coordinated writer per scope, independent QA, source-bound evidence, reviewed compatibility-preserving changes and reproducible tests. Never expose customer records, private keys or production data in test artifacts. Continue existing authorized fixes; new commercial features and market/cloud expansions need approved scope.

## Fixed ERP home (user direction, 2026-11-28)

- The existing home route must use four real scoped KPIs, four to six working quick actions, at most eight core modules, five alerts and five recent transactions, in that order. Secondary destinations stay behind More. This supersedes older dense home reference layouts below.
- Latest user correction: preserve the existing card shapes and colors. Reuse smart-tile/exec-kpi-card styling and saved appearance/tone preferences; only rearrange the home and add missing functions. Do not apply a new green/blue palette. Preserve invoice styling and protected mobile runtime.
- Read committed records only; show currency and scope, never combine currencies implicitly or invent a value on failure. Read financial projections off the HTTP event loop and retain explicitly dated offline summaries.
- Personal preferences cannot update business accounting configuration. A profile title is not authorization; current local SQLite authentication is proprietor-only and must not pretend to support employee role switching.


## Invoice interaction and first-run setup (user direction, 2026-11-28)

- Keep the invoice's existing colors, card radius/padding, row and control heights. Adapt the available modal height for the keyboard, with fixed header/footer, a scrolling body and no horizontal overflow. Keep light/dark contrast and RTL.
- Catalog lookup must debounce, yield during large searches and cancel stale results. Loading/empty/error states must not replace typed input or move the item table. Selection never posts an invoice.
- Autosave invoice drafts on web and Android, recover after reload/restart, preserve separate item/free rows and explicit discard. Persistence failures must be visible; successful posting removes the draft, never replays it.
- First-run setup and user preferences must persist in the actual workspace database, preserve existing records and valid defaults, and be repeatable without duplicate accounts, cashboxes or warehouses. Restore remains explicit; opening the wizard never imports data or posts balances.
- Validate setup and preferences at the server/native boundary and test against synthetic data. Default choices must correspond to implemented behavior; do not expose a pretend feature merely to fill a setup screen.

## Complete data management (user direction, 2026-11-27)

- Complete missing create/read/search/filter/update/delete paths in the existing modules, using their actual web SQLite API and Android SQLite bridge. Reuse existing operations and screens; reports are derived views, not independently editable financial records.
- Validate on the service boundary, enforce workspace access, reject stale edits, and protect references and posted financial history. Confirm deletion in the UI and retain entered data on a failed save.
- Verify each operation on isolated synthetic databases and the rendered UI. Never delete or modify production records to test CRUD. Preserve original imported archives and use the existing reversal/archive mechanisms for posted documents.

## Active screen accessibility (CRUD integration, 2026-11-27)

- Keep parked and exiting FlowStack screens inert and hidden from accessibility while retaining their state for Back. Only the active screen may expose controls; verify focus, Back, and nested navigation before updating its runtime lock hash.
- Android acceptance must return through visible Back after process restart because navigation state is restored; hidden dashboard nodes cannot prove that Home is active.

## Excel export/import compatibility (reported defect, 2026-11-27)

- The app's own inventory exports must be readable in card import above 2000 rows. Keep the shared 10000-row bound across the reader, server and native atomic commands; retain file-size and populated-column guards.
- Export a dedicated item-card sheet with string barcodes, reference prices, unit conversions, currency and status. Prefer it automatically on import. Report purchase/sale totals and quantities are not item prices or opening balances.
- Recognize older NASQO inventory reports explicitly and preview only their card metadata. Reimport skips existing cards without changing stock, valuation or history. Blank formatting must not be treated as populated rows or columns.

## Immediate operation after setup or restore (user direction, 2026-11-27)

- The user explicitly requires a new business and a restored supported backup to work immediately, without manual posting-account setup or a mandatory quantity/cost approval workflow. This supersedes earlier requirements below that made those steps mandatory for routine use.
- Prepare dedicated system posting accounts and ordinary workspace defaults automatically. Preserve valid explicit mappings; never repurpose a customer/supplier account by guessing its name or silently change its historical balance.
- Initialize imported stock once from the supported source by product, warehouse and currency. Preserve existing confirmed quantities and subsequent local purchases, original documents and source bytes. Record the valuation basis and a balanced opening separately; do not replay old invoices/transfers or add their quantities twice.
- Keep migration provenance and exceptional source references available in an optional diagnostic view, not as a large technical warning or repeated “unapproved” badges throughout normal reports and invoices. Real validation failures must remain actionable in the affected document.
- Test first use, imported use, upgrade of an already quantity-approved workspace, repeated initialization and native backup round trips. Private source validation stays outside the repository. Do not change package/signing identity or publish a release without successful checks.

## Prototype Instructions

In ChatGPT Work Mode, run `sites-preview start "$PWD"`, open `http://terminal.local:4173/` in the cloud browser, and verify the rendered app and its primary interactions. Keep that preview open and tell the user to inspect it in the cloud browser; do not present the local URL as a user-facing chat link. In Codex Desktop, run the local server yourself, open the preview in the in-app browser, and provide the clickable local URL. Do not deploy to Sites unless the user explicitly asks to share, publish, or deploy. Do not give the user server-start instructions when you can run it.

Before planning or implementing any mobile-app change, read this `AGENTS.md` in full. It is the source of truth for the template's runtime and component guidance.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

## NASQO Reference States

- Preserve the ten selected reference states: purchases creation menu, export side menu, activation modal, account picker, dense supplier statement, new transaction modal, compact account creation, extended account creation, currency exchange, and WhatsApp notification settings.
- Also preserve the third five-state set: extended account creation over the shop account list, the expanded opening-balance variant, invoice creation over the dashboard, warehouse creation over the warehouse list, and inventory movement report with its four-item export menu.
- Preserve the fourth five-state set: compact account creation, the orange-label account picker, the dashboard's nine-item upper-left add menu, the purchases five-item export/import menu, and the selected supplier's six-item operations menu over a scrolled list.
- Preserve the fifth pair: the eight-card dashboard and its right-side navigation drawer. Use the reference card order (sales/purchases, clients/employees, transfers/shop, measurements/new measurement), red/green balances without metadata, nine compact quick actions, and the small version/link footer. Keep NASQO's own version and brand assets.
- Preserve the sixth five-state set: the cash-purchases supplier statement, the closed purchases list, and the three continued drawer views covering warehouses/accounts/backups, cloud/photo backup controls, and help/about actions. Drawer headings and rows remain part of one scroll surface beneath the fixed toolbar.
- Preserve the seventh five-state set: the simple-entry screen, the cash supplier statement scrolled to older transactions with its six-item operations menu, the purchases export menu, and the drawer's backup and help/about scroll states. The latest three attachments repeat the cash menu, purchases export and simple-entry references; they refine those same states rather than adding separate screens.
- Preserve the eighth three-state set: the cash statement currency dropdown, its nine-criterion search menu over a long transaction, and the landscape cash-purchase invoice preview. The two supplied invoice images are duplicates of the same document state.
- The cash currency overlay has five centered text options: ريال, عملة 2, دولار, جميع العملات بدون مصارفة, and مصارفة الكل بعملة ريال. The search menu is a separate upper-left text-only overlay containing all, number, description, document number, sender, recipient, company, debit amount and credit amount criteria. Keep both menus local and keep the ledger's fixed filters and totals visible.
- The landscape invoice preview is rendered document content with a bilingual business header, bordered title/banner, date and number, recipient, five-column RTL item table, quantities, totals and amount in words. Transaction 1140 uses two illustrative one-unit lines of 1,500 each and a 3,000 total. Preserve NASQO's explicit preview banner and keep document zoom/navigation inside the prototype; no actual printing, downloading, sharing, file creation or accounting write is implied.
- Simple entry is a full screen with separate from/to account search and selection controls, orange balance strips, an account-swap action, amount and currency, description, document number, and bottom save/cancel actions. Its fields and account selection remain local demonstration state; a save must not create a real ledger entry.
- The cash statement operations menu is a text-only lower-left overlay roughly 48% of the screen wide with six approximately 45px rows. It sits above the fixed totals footer without dimming the ledger, retains the cash supplier context, and uses invoice, return, transfer, currency exchange, quote and order actions. Older demonstration rows must be scrollable beneath the fixed filters/table heading; preserve the first six cash rows as well.
- The cash supplier has a distinct statement with blue cash transaction types/amounts/dates, zero running balances, multiline details and six visible representative rows. Preserve the existing credit-supplier statement separately. Cash totals are demonstration period totals, not a claim that the displayed six rows sum to the complete ledger.
- Backup, restore, cloud, image sharing, import, update and contact items remain local preview actions. Their presence must not initiate actual file selection, account linking, uploads, restores, messages or production writes. Retain NASQO identity/library icons and an honest preview response for unsupported destinations.
- The navigation drawer starts beneath the full-width toolbar, occupies roughly 84.4% of the screen, and scrolls as one surface including its brand hero. Its first nine entries are language/appearance, notifications, SMS, WhatsApp, reports, quotes, orders, trash, and settings, followed by the warehouse group. Existing activation remains reachable further down; no live WAHA status is implied by this design.
- Keep these menus distinct: the dashboard menu is text-only with nine actions; purchases exports include PDF print/share, Excel export/share, and account import; the contextual supplier menu contains invoice, return, transfer, currency exchange, quote, and order actions. Invoice/return/quote/order and currency exchange retain the selected supplier context.
- The purchases filter panel stays fixed beneath its toolbar while the denser supplier list scrolls. Keep card number badges, approximately 70px card height, and 10px gaps; enough mock suppliers should exist to demonstrate the scrolled state. Import/export controls remain demonstrative feedback without reading files, creating files, or making network requests.
- Account opening-balance controls must expand within the same centered modal and expose amount, currency, opening description, and debit/credit choice. Initial messaging selections are SMS and “لا ترسل”; the reference expanded state uses WhatsApp and “بعد التأكيد”. These remain local prototype selections.
- Invoice item/free-form, cash/credit, and purchase/sale choices are independent groups. Inventory report exports contain only PDF print/share and Excel export/share; statement balance-confirmation actions do not belong in this menu.
- Match their layout, density, and financial color semantics while keeping NASQO branding and library icons; do not copy the reference application's logo or legacy clipart.
- Keep live device/form times, mock account names, and protected device chrome; these are documented differences from the reference screenshots rather than a claim of pixel-for-pixel identity.
- Prototype actions must remain demonstrative: no real message, activation request, or export side effect is allowed unless the user explicitly asks for live behavior.

## Explicit local SQLite production direction (2026-11-18)

- The user explicitly wants a NEW empty, working NASQO ERP using one local
  operational SQLite database. An initial schema/workspace is fine; starter
  customers, products, invoices, balances or auto-imported backups are not.
- Native accounting writes, invoices, groups, accounts, inventory and reports
  are requested as REAL SQLite behavior, not prototype-only simulations.
- Existing UX/reference states are retained where practical; they do not
  authorize replacing the database with Firebase, IndexedDB or MariaDB.
- Manual restore is user-initiated only. Never import a private legacy backup
  automatically. Test imports on isolated temporary databases.
- A production server requires a persistent SQLite mount and authenticated
  remote access. Never commit secrets, the database file or source backups.
- Preserve the existing published deployment. Review and test the independent
  SQLite deployment before switching any public traffic to it.

## Invoice item selection and inventory destinations (user direction, 2026-11-25)

- Keep **ملف الأصناف** (item master/catalog) and **حركة المخزون** (inventory movements) as distinct destinations.
- Selecting an item while editing an invoice adds or updates the invoice line in place. It must never automatically open native stock reconciliation, stock-count filters, or an inventory-movement screen.
- Unverified imported stock may be selected and retained in a local UI draft. This is not approval of its quantities or valuation. Preserve the native posting guards; explain any blocked posting inside the same invoice.
- Stock reconciliation remains a separate, explicit settings action only. Do not inject a reconciliation screen or a reconciliation action into invoice item selection.

## Legacy backup fidelity (user direction, 2026-11-25)

- Preserve full imported notes, source references and recorded header/line discounts. Display recorded metadata without recalculating historical ledger amounts or subtracting an already included discount again.
- Repairs must also work for previously activated legacy archives, using the verified embedded source where needed; do not require a destructive re-import or overwrite later local edits.
- Inventory transfer dates must be read from the original supported date fields. Item history must be fully reachable through pagination; search results must keep their paging controls.
- Show a saved legacy catalog cost as a reference price, separately from approved operational stock cost. Never approve quantities or valuation by displaying that price.
- Make historical offers, deleted documents and alerts accessible from their corresponding normal destinations. Preserve original deleted/inactive status; creating a local draft or changing a reminder's local read state requires an explicit action. Opening these screens must not post financial entries, restore deleted entries to balances or schedule notifications.
- Bind a draft copied from a legacy record to the verified source SHA as well as the workspace. Reused account/item IDs after backup replacement must not allow that draft to be submitted to another business.
- Never commit a private source backup, restored database, private snapshot, customer data or monetary values in test artifacts. Use synthetic data for visual evidence.

## Editing Boundary

- Build app-specific UI in `src/Prototype.tsx` and `src/prototype.css`.
- Treat `src/App.tsx`, `src/main.tsx`, `src/styles.css`, `src/mobile/`, `public/assets/iphone/`, `public/assets/android/`, `public/assets/status/`, `vite.config.ts`, `worker/index.js`, and `scripts/prepare-sites-build.mjs` as protected runtime files. Do not edit, replace, remove, or recreate them unless the user explicitly asks to change the mobile runtime itself. For an explicit runtime change, update the affected lock hashes only after verifying the new runtime behavior.
- Run `npm run check:runtime` before preview or handoff. If it fails, restore the protected runtime instead of weakening or bypassing the check.
- `npm run build` preserves the mobile runtime and prepares the static Cloudflare Worker output required by Sites. Before a Sites handoff, confirm `dist/client/index.html`, `dist/server/index.js`, `dist/.openai/hosting.json`, and source `.openai/hosting.json` exist, then run `npm run test:sites`. Do not replace this project with a Vinext starter.

## Runtime Contract

- Preserve the mobile device runtime unless the user's task explicitly asks otherwise. Do not replace it with a standalone page. Visual fidelity applies to app-owned content inside the device screen, not to template-owned device chrome.
- Keep `App` composed around `PhoneFrame` -> `KeyboardProvider`, with `StatusBar`, app content, `HomeIndicator`, and `KeyboardDock` mounted inside the phone frame. `StatusBar` and the iOS home indicator are overlaid device chrome. When the Android keyboard is closed, the app viewport reserves the protected navigation-bar region instead of painting behind it. When the Android keyboard is open, preserve the current full-screen keyboard layout: its asset includes the IME navigation strip and the separate black navigation bar is hidden. iOS screens continue to paint behind the home-indicator area and own their safe-area content padding.
- Preserve the `iPhone` / `Pixel 10` device picker and both calibrated device presets. The Pixel screen is `427 x 952`; its `32 x 32` camera circle and `public/assets/android/navigation-bar.svg` bottom navigation bar are protected device chrome, not app content.
- Preserve the device picker's intentionally lightweight Codex styling in the top-right corner: its trigger wrapper is borderless and transparent, its trigger sizes to content, and its right-aligned menu uses the compact 3px inset plus the specified hairline and elevation shadow layers. Keep the prototype root and default app screen white.
- Preserve `StatusBar` as live device chrome, including its platform-specific typography, source status-icon assets, and spacing. Pixel 10 uses Roboto, Android indicators, and 32px top, left, and right padding. iPhone uses its iOS indicators, system typography, and calibrated spacing. Do not hardcode screenshot times like `9:41` into the status bar, replace its real-time clock, or move status bar content into app markup unless the user explicitly asks for a fixed/mock device time.
- `PhoneFrame` owns the calibrated device frame, screen portal, device picker, camera cutout, and custom cursor. Keep device assets in `public/assets/iphone/` and `public/assets/android/`; if an asset fails to load, repair the asset path or restore the asset instead of removing the frame, keyboard, or image render.
- Use `MobileScroll` directly for simple single-screen prototypes. Use `FlowStack` for conventional multi-screen flows whose routes can own their fixed header and footer; when using it, define each route as a `FlowScreen`: `{ id, header?, headerHeight?, footer?, footerHeight?, render }`, and use `flow.push(screen)`, `flow.pop()`, and `flow.replace(screen)` from `FlowStack` render callbacks or `useFlow()` instead of introducing another router.
- Use `Carousel` for a carousel, horizontal rail, swipeable cards, image or media strip, horizontally scrollable cards, chip rail, or other horizontal collection.
- For a layered app shell—such as a persistent composer, independently presented sheet, pushed/peek sidebar, or app-wide transition—compose directly in `Prototype.tsx` rather than forcing it through `FlowStack`. Keep app-owned fixed chrome as sibling layers outside `MobileScroll`.
- When using `FlowScreen`, put route-owned fixed headers or footers in `FlowScreen.header` or `FlowScreen.footer`. Set `headerHeight` to the visible app-toolbar height; `FlowStack` adds the device's top safe-area/status-bar inset automatically. Do not include `StatusBar` or its height in the header. Set `footerHeight` to the full app-footer height. `FlowScreen.footer` is an overlay, not reserved layout space; screens using it must add their own bottom content padding such as `padding-bottom: calc(var(--flow-footer-height) + var(--mobile-safe-area-height) + 24px)` so final content can scroll above the footer while still painting behind it.
- Render only scrollable content inside `MobileScroll`; it is for content that should move with scroll and rubber-band overscroll. Keep app-owned headers, nav bars, tabs, composers, and overlays outside it. This keeps scroll physics, safe areas, keyboard insets, scrollbars, and drag click suppression active without letting content paint under fixed chrome.
- Buttons, links, cards, and images inside `MobileScroll` should still allow drag scrolling when the pointer moves beyond tap slop. Use `data-scroll-drag="ignore"` only for rare controls that must own the drag gesture themselves.
- Do not add `var(--keyboard-height)` to ordinary screen/content padding inside `MobileScroll`; the scroll viewport already shrinks above the simulated keyboard. For custom fixed composers, search bars, or toast chrome, use `useKeyboardInsets().bottomInset`. It is relative to the app viewport: Android returns `0` while the closed-keyboard viewport already reserves navigation, then returns the keyboard height while open; iOS continues to clear the home indicator while closed and ride directly above the keyboard while open. Do not pin custom bottom chrome to `bottom: 0` or only `keyboardHeight`.
- Use `KeyboardInput`, `KeyboardTextarea`, or `MobileTextField` for every text-entry control. A raw `input` or `textarea` disconnects focus, keyboard animation, safe-area insets, and attached surfaces.
- Use `BottomSheet` for phone-scoped sheets. Its props are `open`, `onOpenChange`, `title`, optional `description`, optional `snap`, and `children`; it renders through the phone screen portal and dismisses the keyboard before opening.

## Horizontal Carousels

- Use `Carousel` for horizontally draggable cards, images, media, chips, or other horizontal collections. Do not recreate these with `overflow-x`, custom pointer handlers, or a generic div.
- `Carousel` can be nested directly inside `MobileScroll`. It owns horizontal gestures and automatically yields vertical gestures to the parent.
- Never put `data-scroll-drag="ignore"` on or around a `Carousel`; doing so prevents vertical parent scrolling when a gesture begins inside it.
- Do not add CSS scroll snapping to `Carousel`; its runtime owns momentum and release motion.
- Use `data-scroll-drag="ignore"` only when a control must prevent parent scrolling in every drag direction.

See `src/mobile/COMPONENTS.md` for the full component and gesture contract.

## Keyboard Rule

The simulated keyboard is a separate top-layer component. Before presenting anything that behaves like iOS navigation or modal UI, dismiss it first.

Call `keyboard.hide()` before:

- pushing, popping, or replacing FlowStack routes
- opening bottom sheets, action sheets, dialogs, menus, or navigation sheets
- starting transitions where the destination should not inherit text-input focus

`FlowStack` already hides the keyboard for `push`, `pop`, and `replace`. `BottomSheet` already hides it before opening. If you add new modal/sheet/navigation primitives, follow the same rule.

When a composer, search surface, or other keyboard-attached component closes, call `keyboard.hide()` in the same event before changing that component's open state. Position attached surfaces from `useKeyboardInsets()` rather than a separate timer or visibility flag so both dismiss together.

When any text-entry control loses focus, dismiss the simulated keyboard. If the control is custom or does not use the runtime's keyboard-aware fields, handle its blur event and call `keyboard.hide()` explicitly. Keep the keyboard open only when focus is moving directly to another text-entry control that should share the same keyboard session.

## Interaction Rules

- Do not trigger buttons or inputs after a pointer has become a drag. Preserve the drag suppression behavior in `MobileScroll`.
- Do not allow native browser image/file dragging inside the phone frame. Preserve the phone-level `dragstart` suppression and non-draggable image styles so scroll drags that begin on images still scroll the prototype.
- Use `KeyboardInput`, `KeyboardTextarea`, or `MobileTextField` for text entry so the simulated keyboard and safe-area insets stay connected.
- Fixed phone chrome should not animate with pushed screens. Screen content can animate; the status bar, camera cutout, and preview chrome should stay put.
- Keep the keyboard below the home indicator/safe area layer in z-index, and above ordinary app UI while visible.
- Keep the home indicator as the topmost safe-area layer in the z-index above everything else in the prototype.

## Free invoice lines (user direction, 2026-11-25)

- A free invoice supports manually named lines with quantity, price and a calculated total. These are descriptive lines, with no inventory item or warehouse linkage and no stock movement.
- Persist free lines atomically with the local invoice, include them in native backups, and read them for preview/PDF. Repeating a confirmed operation must not post twice.
- Keep existing amount-only free invoices readable. Switching between stock and free modes must preserve separate unsent rows; it must not convert unverified imported quantities into approved stock.

## Separate quantity approval (user direction, 2026-11-25)

- Allow the user to review and explicitly confirm the displayed current quantities for a selected warehouse, independently of cost approval. Keep this action in settings, not invoice item selection.
- Freeze the reviewed all-time warehouse quantities once. Bind the review to the source SHA, workspace, selected rows and current review hash. A stale review must fail without partial writes. Repeated confirmation must be idempotent.
- Quantity-only approval must not replay historical movements, create stock movements or financial entries, or approve reference prices. Keep cost-pending quantities out of inventory valuation and preserve costing guards for invoice posting.
- A later explicit valuation must retain the approved quantity without another quantity movement. Display quantity and cost approval states separately, including in reports, catalog and invoice validation.
- Display stock quantities to three decimal places so review values match persisted quantities; money remains two decimal places.

## Android brand artwork (user direction, 2026-11-25)

- Use the supplied complete NASQO calculator/cube/Arabic wordmark image for the launcher icon and startup screen. The matching source is `public/assets/aistudio/NASQO_PRO_ERP_800_022d325f.png`. Preserve its artwork and transparency.
- Keep it inside adaptive-icon safe margins. Configure native resources after `flutter create` so Flutter's default icon cannot return. Preserve package/signing identity.
- The Android display name under the launcher icon and in system app information must be «نسقو برو» in Arabic. Keep the applicationId unchanged.

## Imported inventory display estimates (user direction, 2026-11-25)

- Android inventory reports must show the available estimated remaining value explicitly, separately from approved valuation. Never label an excluded, unapproved valuation as an ordinary zero stock value.
- Use the selected price basis for comparison estimates, retaining signed quantities and separate currencies. A displayed estimate must not approve quantities/costs, post entries, or unlock invoice posting. Keep financial consumers on approved `remainingValue` only.
- Keep estimate and approval status distinct in report exports as well as the on-screen footer. Private backup comparisons stay outside the repository.

## Integrated reference management (user direction, 2026-11-25)

- Cashbox/account reference editors must use the NASQO header, field, action and scrolling patterns. Do not ship raw browser buttons or visibly stacked management forms.
- Keep the originating invoice/voucher mounted with its inputs intact, but hide/inert covered dialogs. Only the current management step is visible and interactive.
- System Back closes the account combobox before the cashbox editor, a confirmation before its editor, and reference management before the originating document. Management save/select/cancel must never post that document.
- Verify rendered narrow/landscape/dark layouts and reachable list/footer actions with synthetic data; a passing bridge test alone is not mobile visual acceptance.

## Item history scope and catalog validation (user screenshots, 2026-11-25)

- Item history must show its warehouse/currency/date scope. Provide an explicit full-history choice without changing the parent inventory report filters; reset paging and discard stale responses when switching scope. Label movement price currency when showing multiple currencies.
- Never replace a missing/zero optional-unit factor with 1 silently. Unit 2 is a whole positive count of base units; unit 3 is a whole positive count of unit 2. Keep supported multi-unit fields operational and disable selecting an undefined default unit.
- Catalog validation must explain the actual rejected field, retain the form, and avoid a green success-style error toast. Catalog creation does not establish stock/cost; unchanged precise average costs must survive metadata edits without rounding.
- Keep the default-unit and expiry controls in separate usable rows on narrow screens and with enlarged text.

## Cashier defaults and shortcuts (user direction, 2026-11-25)

- Provide integrated cashier settings for warehouse, cashbox, customer account, currency and quick item shortcuts. Store these in workspace SQLite settings and preserve them through native backup/restore.
- Defaults initialize a new cashier invoice only. Reuse the existing invoice posting path; never alter old invoices or stock when saving settings. Missing defaults remain explicit, without selecting an arbitrary account/cashbox.
- Clear shortcuts only after confirmation, and persist on Save; never delete products or stock. All shortcut selections and cashier buttons remain reachable by paging.
- Changing currency clears incompatible customer/cashbox choices. Preserve edits on failed settings save; header/system Back must handle unsaved changes. Keep the NASQO visual style and narrow/dark layouts.

## Document reference defaults (user direction, 2026-11-26)

- Continue the current worktree when adding catalog features. Batch one shares workspace references (warehouse, account, cashbox, currency), not a separate app/database.
- Resolve a new document's cashbox by account, then account group, then system, always matching its currency and active status. Cashier-specific cashbox is a fallback before system. Explicit manual selection takes priority; changing currency must not silently substitute another box.
- Save defaults in workspace SQLite settings and round-trip backups, remapping web IDs. Defaults never change a saved document or an open/restored draft, post entries, replay history, or approve stock/cost.
- Keep missing defaults explicit. Saving or cancelling reference management never submits its originating invoice/voucher. Existing native posting restrictions still apply.

## Catalog creation independent of warehouses (user direction, 2026-11-26)

- Adding a product card must work before any warehouse exists. Do not require a warehouse field, assign a hidden default warehouse, or create a placeholder warehouse.
- New cards have zero stock and cost, with no journal or stock movement. Keep native backup/restore and metadata editing operational for unassigned cards.
- In the current per-warehouse stock model, the first explicitly posted purchase assigns a pristine local card to the invoice warehouse atomically. A failed/repeated posting must not leave a binding or duplicate movement; existing or imported stock must never be rebound or approved through this path.

## Purchases while old inventory cost is pending (reported invoice defect, 2026-11-26)

- Quantity-approved imported stock may receive a new purchase at its explicit invoice price. Keep the old opening quantity and its unapproved cost separate from the recorded value of new purchases; never average the unknown opening cost as zero or approve it implicitly.
- Apply the same rule in invoice UI, posting-account resolution, native posting, linked purchase returns, reports and native backup validation. A later opening-cost approval posts only the old value and preserves subsequent purchase quantities/value.
- Purchase price suggestions use recorded purchase prices in the correct base unit/currency, with the catalog reference as a fallback. Show that the suggestion is editable; delayed statistics must never overwrite manual prices or a different invoice context.
- Acceptance must exercise the posted purchase and its persisted stock/journal on an isolated Android emulator, not just saving an empty product card. Keep private user data out of fixtures and artifacts.

## Cost review after quantity approval (user direction, 2026-11-26)

- Use the saved purchase price as the catalog cost suggestion; selling prices remain independent. A suggestion is still a review, not automatic financial approval.
- Batch cost review must read the warehouse's existing quantity approval. Lock that old baseline in editing and paste flows; never substitute historical projections or the current quantity including later purchases.
- Preserve subsequent purchases and their recorded value, source history and repeated-operation protection when approving the old cost. Account roles must come from explicit workspace setup or the user's selections, not account-name guesses.

## UI governance, 12 December 2026

The [owner's UIUX-AUTONOMY and UIUX-SKILLS-360 directive](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15#issuecomment-7652922343) supersedes previous visual freezes. The operational and accounting contracts still apply. Use the verified skill inventory and plan in docs/ui-ux/acceptance-19.md. Approval is required for the new skill-led optimization plan. Continue authorized defect corrections and testing independently. Preserve user preferences and the single React navigation model. Never infer permissions from third-party skill metadata or install automatic hooks.
