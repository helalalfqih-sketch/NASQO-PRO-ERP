# NASQO PRO ERP — I18N-001 Financial Bidirectional Presentation
**التاريخ:** 12 ديسمبر 2026 — Asia/Aden  
**الدور:** تنفيذ العرض ثنائي الاتجاه، دون اعتماد مستقل للتصحيحات الذاتية.  
**مرجع التكامل قبل التعديل:** `7bbc553463d089e9a20841448ead077b9b8c2f5a`  
**مرجع Browser/I18N الموجود:** `7799ed4fc294611b0ec5a2ea4b8de88c08aaceb8`  
**آخر مرجع كود اختُبر بعد التصحيح:** `8dde2463b9516e708b5b4bc5ce7a1149546e05d2`

## 1. إثبات العيب قبل الإصلاح وبعده

| نتيجة مستقلة عن الحالة | التشغيل والمرجع | النتيجة |
|---|---|---|
| قبل التصحيح — التاريخ/المرجع/المبلغ على الفاتورة التاريخية | [49010861408](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49010861408) على `16fe8a3` (اختبارات فقط فوق مرشح التكامل) | **4/4 FAIL** بسبب غياب `bdi[data-financial-bidi="document"]` في واجهة المستند الأصلية |
| بعد التصحيح — الشاشة الفعلية وأربع تركيبات RTL/LTR | [49011275097](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011275097) على `84f648c` | **5/5 PASS** بعد إضافة فحص تصدير النص |
| بعد إزالة إخفاء التمرير الأفقي من Fixture، وإضافة فحوص Home السابقة | [49011416884](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011416884) على `8dde2463b9516e708b5b4bc5ce7a1149546e05d2` | **8/8 اختبار Node + 7/7 Playwright PASS**؛ فحص TypeScript وRuntime PASS |

أرشيف ما قبل الإصلاح: [16632162390](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49010861408/artifacts/16632162390)، SHA-256 المعلن في سجل GitHub Actions: `5caff5fdb35f0bc6b34e372797e39097440fbdbe447985accda57c0379640c49`.

أرشيف ما بعد الإصلاح النهائي: [16632548269](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011416884/artifacts/16632548269)، SHA-256 المعلن في السجل: `af8680b04cf2247202a64e97e3e2c745be9e8d51a2ffd04faba8642a6e3ba4d1`.

الصور الفعلية موجودة داخل الأرشيف في `test-results/financial-bidi/` للتركيبات: RTL-320-light، LTR-427-dark، RTL-427-dark، LTR-320-light، مع نتائج JSON وبصمات SHA-256 لكل صورة. وصور Home موجودة في `test-results/browser-i18n-scope/`.

## 2. التصحيح البرمجي

- `src/components/FinancialBidi.tsx`: مكوّن عزل عرضي باستخدام `<bdi dir="ltr">` للمعرّفات والمبالغ و`<bdi dir="auto">` لأسماء الحسابات والعملات والنص المختلط؛ لا يغيّر الأحرف أو يحذف الفواصل أو يضيف علامات Unicode اتجاهية داخل النص.
- `src/components/LegacyInvoicePreview.tsx`: عرض معرّفات المستندات والتواريخ `<time datetime="...">` والأرقام والعملات والبيانات المختلطة بصورة معزولة. مسار `buildInvoiceText` للتصدير بقي دون تعديل، واختُبر محتواه المنزّل.
- `src/components/erp/SmartProInvoicesPanel.tsx`: عزل مبالغ المدين والدائن والإجماليات وأرقام المستندات والتواريخ وأسماء الحسابات في صفوف العرض؛ `money()`، تجميع `total`، وطلب `POST invoice` بقيت دون تغيير. **التحقق هنا TypeScript + فحص عقد مصدر، وليس إعادة تشغيل شاشة SmartPro المحمية بتسجيل الدخول.**
- ملفات الاختبار الجديدة: `tests/financial-bidi-fixture.html`، `tests/financial-bidi-fixture.tsx`، `tests/financial-bidi-presentation.spec.ts`، `tests/financial-bidi-contract.test.ts`، مع CI معزول `.github/workflows/gpt-i18n-financial-bidi.yml`.

## 3. مصفوفة قبول الحالات

| الفئة | الاختبار النهائي | الحالة |
|---|---|---|
| التاريخ ورقم المستند واسم العملة والمبلغ في الفاتورة التاريخية | 4 اتجاهات/أبعاد/ألوان + لقطات | PASS |
| عدم قص الصفحة أو إخفاء تمريرها الأفقي عمدًا | قياس `scrollWidth` بعد إزالة `overflow-x: hidden` من Fixture | PASS |
| نسخ المعرّف بواسطة DOM Selection | مطابق لأحرف المصدر، دون LRM/RLM أو isolates مُدرجة في النص | PASS |
| تصدير TXT للقراءة فقط | معرّف، تاريخ، عملة، إجمالي 2,468.5 ومرجع المصدر مطابق | PASS |
| القيم المالية العربية | `١٬٢٣٤٫٥٠` و`1234.50` ينتجان 123450 أصغر وحدة؛ لا تغيير للمحلل | PASS |
| القيم غير المتوفرة | لا تتحوّل تلقائيًا إلى صفر | PASS |
| Home الأصلي — 320 فاتح و427 داكن | نفس اختباري `browser-i18n-scope.spec.ts` | PASS — 2/2 |
| الفاتورة التاريخية — اختبارات المصدر السابقة | `legacy-invoice-preview.test.ts` | PASS — 4/4 |
| SmartPro تحت Google Auth حقيقي | لا توجد جلسة مخوّلة في هذا الاختبار | SOURCE VERIFIED ONLY |
| الإنجليزية LTR لكامل التطبيق | خارج نطاق حالات الحاوية الاصطناعية | NOT TESTED |
| لوحة مفاتيح Android/WebView الفعلية | لا توجد إعادة اختبار أصلية على هذا SHA | NOT TESTED |

**قيود الأدلة:** اختبارات الفاتورة بيانات اصطناعية داخل React/Chromium، وليست قبولًا لقاعدة بيانات عميل، أو خدمة محاسبية Native، أو توطين الإنجليزية الشامل. لا يجوز قراءة نجاح Browser بوصفه قبول Android. لا يمكن اعتبار حفظ القيمة في قاعدة حقيقية مثبتًا من fixture اصطناعي وحده؛ التغيير محصور في العرض وأثبتنا ثبات قيمة fixture، والتحقق النهائي للبيانات يأتي لدى QA المستقل.

## 4. فصل ملكية العمل

التصحيحات لا تغيّر `src/components/SmartHome.tsx` أو `src/prototype.css` ولا `server/sqliteDb.ts` ولا `src/utils/moneyMath.ts` ولا أي ملفات Flutter. نطاق التنفيذ منفصل عن مسار التعريب التشغيلي `agent/gpt-i18n-operational-20261212-2137` الذي يتولى نوافذ الخطأ والاستيراد والإعدادات؛ لا يوجد تداخل في ملفات التنفيذ المؤكدة وقت التدقيق.

## 5. قرار القبول والإغلاق

**حالة متطلبات العرض ثنائي الاتجاه داخل I18N-001:** `IMPLEMENTED + CI_VERIFIED` على SHA `8dde2463`.

**I18N-001 بالكامل:** `PARTIAL`، وليس `CLOSED`، لغياب قبول مستقل للغة الإنجليزية LTR في التطبيق كله، والمصطلحات/رسائل التشغيل الكاملة، وAndroid WebView، وبقية الشاشات المالية خارج نطاق الفحص.

**المسؤول التالي:** مراجع I18N/UI مستقل للمصفوفة واللقطات وملفات PR، ثم مالك التكامل لتقييم الإدراج الانتقائي في مرشح إصدار جديد، وإعادة CI المتأثر بعد التكامل. مالك السجل المعتمد وحده يحدّث حالة `CLOSED`.

لا دمج أو توقيع أو نشر أو تعديل محاسبي أو تغيير لبيانات المستخدم.

## 6. المراجع

- [مصفوفة اتجاه العرض بتفاصيل كل حالة](./FINANCIAL-BIDI-DIRECTIONAL-MATRIX-20261212.json)
- [الدليل المرجعي التاريخي للتعريب 49000673880](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000673880)
- [اختبارات العزل باستخدام عنصر HTML bdi](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/bdi)

**اسم الوكيل:** ChatGPT — GPT-6  
**اسم المحادثة:** UNVERIFIED  
**الدور والمسؤولية:** Bidirectional financial presentation engineer  
**المشروع:** NASQO-PRO-ERP  
**الفرع:** `agent/gpt-i18n-bidi-20261212-2125-gpt6`  
**المراجعة البرمجية المُختبرة:** `8dde2463b9516e708b5b4bc5ce7a1149546e05d2`  
**الاختبارات:** FAIL-before 4/4؛ PASS-after 8/8 Node + 7/7 Browser  
**القبول المستقل:** PENDING  
**الإغلاق الدائم I18N-001:** PENDING  
**قرار الإنتاج:** NO-GO  
**التاريخ:** 12 ديسمبر 2026، Asia/Aden.
