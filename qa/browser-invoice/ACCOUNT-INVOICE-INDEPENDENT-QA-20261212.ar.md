# NASQO — Original Account and Invoice Reference Semantic Acceptance (4 cases)

## Authority and provenance
- Original source: `143820c42d76c07ad4543cadb0ade0a5d5e2b0b4`
- Current rewritten browser source: `7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8`
- Integrated application candidate (immutable): `7bbc553463d089e9a20841448ead077b9b8c2f5a`
- Original source test files: `tests/{third,fourth,seventh,eighth}-reference-qa.spec.ts`
- Rewritten tests: same four paths, calling `tests/reference-current-contracts.ts`
- Matrix of exact original assertions and gaps: `qa/browser-invoice/FOUR-CASE-SEMANTIC-MATRIX.json`
- New independent tests: `tests/account-invoice-semantic-qa.spec.ts`
- Isolated CI: `.github/workflows/gpt-browser-invoice-semantic-qa.yml`
- No production code changes, no shared test overwrite, no real accounting database access.

## Factual source comparison
| Original ID | Original scope | Current replacement | Exact residual |
|---|---|---|---|
| third-reference-qa:29 | Initial invoice items/credit/sale, payment/kind switching, extended-account SMS/never-send, opening balance fields and keyboard behaviors | OP-05 + OP-06 | Current default purchase/payment is business-profile-driven, not the former hardcoded sale/credit. Verify default selection and opening-balance persistence; old simulated keyboard and opening note require approved retirement. |
| fourth-reference-qa:33 | Nine-item Home add menu, compact account settlement, statement account picker, account editing | OP-05 only | Current quick sheet tests account search; no original compact-account edit assertions. Added direct reference manager ID-preserving edit and SQLite immutability test. Historical nine-menu change requires owner approval. |
| seventh-reference-qa:192 | Journal search/clear/swap and four invalid inputs, preview-only local success and reopen | OP-04 | Only Arabic zero is rejected by OP-04. Added negative, same-account and absent-account actual SQLite rejection checks, with reopen. Old preview-only valid-save behavior differs from current real posting and needs owner-approved retirement. |
| eighth-reference-qa:189 | Two 1500-unit lines, total 3000, Arabic words, bilingual document, fit/zoom/pan/reset, historical #1140 | OP-03 | OP-03 proves one real line (75), zoom/reset. Added synthetic real two-line 3000 invoice, raw SQLite read, document bilingual/amount words/zoom and nonmutation. Historical document number and mockup geometry require owner decision. |

## Reused actual CI evidence
- Integration `49006706532` at candidate `7bbc553`: 10/10 jobs successful, including original reference suites.
- `original-1` job `150735894799`: 5/5 passing (includes third:29 and fourth:33).
- `original-2` job `150735894797`: 7/7 passing (includes seventh:192).
- `original-3` job `150735894922`: 11/11 passing (includes eighth:189).
- Current operational job `150735894862`: 21/21 passing. These are current-contract successes, **not owner-approved semantic replacement**.
- Historical failing run `48996667935` remains historical evidence; do not erase.

## New independent execution
- First workflow run `49013968333` failed before Playwright: shallow Git checkout excluded immutable base ancestor; corrected harness by `fetch-depth: 0` without modifying test assertions.
- Playwright test runs `49014045888` and `49014061781` began after the harness correction. The latter adds an explicit discard of the unposted invoice draft through the live UI before fixture reset.
- Final per-case verdict **PENDING until raw final-run logs, exit codes, screenshot/trace and SQL evidence have been inspected**.

## Acceptance rules
No original case receives `INDEPENDENTLY_ACCEPTED` merely because an OP test passed. Require source-bound test evidence and explicit owner approval of any replaced/retired original behaviors (notably first-invoice defaults, Home menu, local-only journal preview, and historical invoice mockup). Synthetic SQLite is scoped to `test-results/playwright-test.sqlite`. Passing UI feedback alone cannot prove financial persistence. Any failures must distinguish harness/environment from product defects, preserve original assertions and test data, and be assigned to the existing implementation owner.

## Safety
No change to accounting implementation, financial formulas, ledger posting, native Flutter, signing, production database, deployment, or protected branches. No merge authorized.

**Agent:** ChatGPT — GPT-6

**Conversation:** UNVERIFIED

**Role:** Account and Invoice Independent Browser Acceptance Owner

**Project:** NASQO-PRO-ERP

**Candidate:** `7bbc553463d089e9a20841448ead077b9b8c2f5a`

**Independent acceptance:** 0/4 pending full original-contract proof

**Global permanent registry closure:** 9/28 (previous checkpoint, not re-audited here)

**Production decision:** NO-GO

**Date:** 12 December 2026, Asia/Aden

## نتائج التنفيذ الفعلي — 12 ديسمبر 2026
- تشغيل GitHub Actions: https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49014432935
- مصدر التطبيق الثابت: `7bbc553463d089e9a20841448ead077b9b8c2f5a`؛ Harness المختبر: `936386fc215a0c27709fc0b4dca76292450a79d9`.
- `npm ci`، `npm run check:runtime`، `npm run lint`: PASS.
- Playwright على SQLite اصطناعية معزولة: 2 PASS / 2 FAIL / 0 SKIP / exit code 1.
- أثر Playwright الخام: artifact `16633473901`، ZIP SHA-256 `fcd54dd7acca55bf4050df24c48384848372fe4cbd71f423c2f7ea0a7605a482`، 19 ملفًا.

| المعرف | النتيجة | الإثبات والفجوة |
|---|---|---|
| third-reference-qa:29 | PASS | تبديل اختيارات الفاتورة دون ترحيل؛ رصيد افتتاحي 1250 باتجاه credit محفوظ بعد إعادة التحميل. تبقى موافقة تغيير إعدادات العرض التاريخية. |
| fourth-reference-qa:33 | FAIL | الحساب المختار متاح، لكن لمس زر `تعديل QA Indigo` اعترضته `div.reference-account-layer`، عند سطر الاختبار 134. لم يثبت إتمام التعديل. |
| seventh-reference-qa:192 | PASS | رفض صفر عربي وسالب وحسابين متماثلين وغياب المصدر؛ SQLite ثابتة بعد إعادة التحميل. يلزم اعتماد إلغاء نمط المعاينة فقط. |
| eighth-reference-qa:189 | FAIL | سُجلت فاتورة اصطناعية حقيقية من بندين 1500+1500، وتطابقت بنود العرض والإجمالي والترويسة ثنائية اللغة قبل محاولة التكبير؛ زر `cash-invoice-zoom-in` خارج viewport عند سطر 246. |

### تسليم هندسي
راجِع `src/Prototype.tsx` مع `src/prototype.css:16236` للتداخل اللمسي لمدير الحسابات، و`src/prototype.css:1216–1224` لتمرير شريط أدوات الفاتورة. لا تخفف الاختبارات باستخدام force-click أو إخفاء العناصر. يجب اختبار اللمس الحقيقي بعد الإصلاح والتحقق من SQLite مرة أخرى.
فشل Harness السابق 49013968333 بسبب shallow checkout، و49014345934 بسبب allowlist وثائق QA؛ كلاهما صحح دون تغيير مصدر التطبيق.
**القبول الدلالي المستقل النهائي: 0/4.** نجاح الحالتين يغطي نطاقًا تشغيليًا محددًا فقط. لا دمج ولا توقيع ولا نشر. NO-GO.
