# NASQO Independent Browser, I18N and Architecture Review — 2026-12-12

Candidate SHA: `7bbc553463d089e9a20841448ead077b9b8c2f5a` (PR #20)
Browser SHA: `7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8` (PR #18)
Prior baseline SHA: `3cada0cbe29262b0018d0ef5f85c3eab0b2f52ef`
Reviewer: ChatGPT GPT-6. Decision: PARTIAL; NO independent permanent closure issued.

## Verified source-level inspection

Compared source of original and replacement reference specs (design, third, fourth, fifth, sixth, seventh, eighth, mobile runtime). Read the replacement `tests/reference-current-contracts.ts`, `tests/browser-i18n-scope.spec.ts`, and repository `AGENTS.md`. Inspected PR #18 and #20 changed files and jobs: integrated run 49006706532 and continuity run 49008301982 are SUCCESS. These are historical/existing CI results, not new executions here. Historical raw screenshot/trace archives have NOT been independently downloaded or SHA-256 recomputed in this review.

AGENTS.md's recent four-KPI Home directive expressly supersedes earlier dense Home requirements, but its old "Preserve the reference states" clauses remain. Exact original-case-by-case owner-approved deprecation/equivalence decisions are necessary. Test identifier preservation and green CI alone are insufficient.

## 18-case decision matrix

| Original evidence identifier | Original contract | Replacement | Independent disposition | Precise gap |
|---|---|---|---|---|
| `design-qa:8` | full primary flow, activation, export and navigation | OP01/05/10 | PARTIAL / NOT CLOSED | activation, export and complete navigation missing |
| `third-reference-qa:29` | invoice defaults + opening balance | OP05/06 | PARTIAL / NOT CLOSED | invoice selection groups and messaging defaults missing |
| `third-reference-qa:82` | warehouse + inventory export | OP01/17 | PARTIAL / NOT CLOSED | four-option inventory report export equivalence unclear |
| `fourth-reference-qa:33` | nine-action add menu, account picker/edit | OP05 | PARTIAL / NOT CLOSED | menu and edit-state confirmations missing |
| `fourth-reference-qa:82` | purchase export, scrolled supplier actions | OP08/09 | PARTIAL / NOT CLOSED | scroll geometry and old six-item menu not proven |
| `fifth-reference-qa:31` | eight-card nine-action home | OP01 | PARTIAL / NOT CLOSED | newer AGENTS home supersession requires approved assertion mapping |
| `fifth-reference-qa:85` | drawer, brands and WhatsApp | OP10/19 | PARTIAL / NOT CLOSED | width, scrolling and lower destinations missing |
| `sixth-reference-qa:81` | drawer categories, activation, backup | OP10/19 | PARTIAL / NOT CLOSED | activation and backup/help states not established |
| `sixth-reference-qa:134` | cash and credit statement isolation | OP07 | PARTIAL / NOT CLOSED | current two-row fixture does not prove six-row historical demo expectations |
| `seventh-reference-qa:65` | backup/about local preview | OP10/18 | PARTIAL / NOT CLOSED | preview side-effect and all lower drawer states not proven |
| `seventh-reference-qa:101` | purchase export, scrolled cash operations | OP09/20 | PARTIAL / NOT CLOSED | scrolled context and action count require equivalence proof |
| `seventh-reference-qa:192` | simple journal search/swap/rejection | OP04 | PARTIAL / NOT CLOSED | strong partial match, pending owner disposition |
| `eighth-reference-qa:76` | cash currency overlay | OP02 | PARTIAL / NOT CLOSED | strong partial match; confirm full five-option contract |
| `eighth-reference-qa:122` | nine search modes | OP20 | PARTIAL / NOT CLOSED | nine options and metadata-only filtering not individually traced |
| `eighth-reference-qa:189` | invoice preview totals and zoom | OP03 | PARTIAL / NOT CLOSED | strong partial match; original bilingual/document preview not all traced |
| `mobile-runtime:100` | keyboard/footer dismiss | browser fixture | PARTIAL / NOT CLOSED | browser Tab and viewport resize not native IME dismissal |
| `mobile-runtime:129` | Pixel navigation/composer | browser fixture | PARTIAL / NOT CLOSED | does not prove Android system insets |
| `mobile-runtime:216` | four-level FlowStack Back | browser fixture | PARTIAL / NOT CLOSED | native keyboard Back contract still unverified |

Every case is PENDING independently approved semantic equivalence, not asserted as a broken product function. Strong partial mappings: seventh-reference-qa:192, eighth-reference-qa:76, eighth-reference-qa:189.

## I18N-001

PARTIAL / NOT CLOSED. The replacement I18N test examines Arabic RTL Home at 320/light and 427/dark, BDI and LTR date tags, overflow, contrast >=4.5, unchanged ledger and inventory. Unsupported extrapolations: complete Arabic operational messages, English LTR, mixed-direction across major screens, currency/numeric formatting, screen-reader semantics and Android IME. Supply targeted exact-source evidence.

## ARCH-001

PARTIAL / NOT CLOSED. Browser tests do not certify module separation. PR #18 contains only a small SmartHome/CSS production diff plus QA changes. Need independent module boundary inventory, React-unified presentation and Flutter-native/Hybrid separation checks, duplicate logic mapping and compatibility assertions. Do not start broad refactoring.

## Required implementation-owner handoff

1. Map each original assertion to formally approved current contract, exact new assertion, case-level raw evidence and disposition.
2. Resolve missing coverage for activation/exports, original menus, supplier scrolling, preview-only side effects and three native keyboard/Back cases, either with legitimate explicit contract supersession or additional focused assertions.
3. Supply English LTR, mixed-direction, currency/error message and accessibility evidence for I18N-001.
4. Supply architectural boundary and external behavior equivalence matrix for ARCH-001.
5. Independent reviewer must sign off separately after verifying returned corrections on exact candidate SHA.

Two private-fixture skips remain unresolved; SKIPPED != PASSED. No authorization to modify PR #15/#17/#18/#20 or main. No test weakening, product data change, signing, publication or merge.

## Dashboard and disposition

Original 18 independently accepted by this reviewer: 0/18 (NOT YET CERTIFIED; not 18 product failures).
I18N-001: PARTIAL. ARCH-001: PARTIAL. Assigned permanent closure by this reviewer: 0/2.
Previous project registry checkpoint: 9/28 CLOSED, not independently revalidated in this review.
Production: NO-GO.
Evidence checksum for original artifacts: NOT RECOMPUTED.
Next owner: Browser implementation owner, I18N/architecture implementation owner, then separate QA reviewer.
Timestamp: 2026-12-12, Asia/Aden (time not independently queried).
