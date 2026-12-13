# NASQO-PRO-ERP — نقطة 06:00، 13 ديسمبر 2026
- Dot، المحادثة UNVERIFIED، تنفيذ هندسي وتحقق. Draft PR #59 مفتوح وغير مدموج على فرع dot المعزول. المراجعة `ba43014bbce25f28099a85c16d75bd8d04587146`، الشجرة المطابقة للاختبار `ca7e5f251d78103d7fafa0f693cac225f321a703`. main ثابت `0336af94f47885fbe9b0d9f676ee2832c88f1207`. لا نشر أو توقيع أو بيانات إنتاج.
- `168fcf6f89c40fe7ad2af3e53d9e760f6f154199`: آخر سعر شراء لا يأخذ شراءً بعد تاريخ نهاية التقرير؛ الاختبار على SQLite اصطناعية 0/2 قبل، 2/2 بعد، مستقل 2/2. من دون تاريخ نهاية بقي السعر 30. بقي رصيد نوفمبر 1,000 وحدة صغرى، ومقدار البند 10 بدل 30 في «آخر شراء». لا تغيير في الكتابات أو القيود.
- `ba43014bbce25f28099a85c16d75bd8d04587146`: عند تغيير وحدة السطر المعدّل يدويًا يحفظ نص السعر دون تحجيم آلي، ويُبطل طلب الاقتراح القديم. الرقم العربي والصفري والإدخال الفارغ تبقى للمدقق الحالي، والأسطر غير المعدلة تظل تستخدم اقتراح الوحدة. قبل 1/4، بعد 4/4، ومراجعة مستقلة 4/4. هذه دوال المصدر، لا اختبار حفظ واسترجاع الفاتورة أو سباق متصفح حي. تعديل server/sqliteDb.ts وsrc/Prototype.tsx وملفَي اختبار فقط. الاختبار لا يثبت حقول أسعار الشراء المستقلة أو منع جميع الاقتراحات التاريخية.
- أوسع حزمة مركزة فعلية لهذا الرأس: 87/87، لا إخفاق أو تخطٍ؛ بناء Web وHybrid نجح. حزمة كتالوج إضافية 18/18 متداخلة معها؛ لا جمع. لا تشغيل CI push/PR لهذا الرأس، ولا Android مثبت أو طابعة أو Browser. لا اعتماد منتج كامل.
- العائق الباقي المثبت: تشغيل Oracle التقويم نفسه 0/2 لأن cost/avg في نوفمبر ما زالا 20 مقابل GL 10. كما بقي fallback لقيمة اليوم عند غياب شراء مؤهل. مُدخل التاريخ وحده لا يكفي: يجب التحقق من posted_cost_minor/posted_base_units، وأثر العكس حسب التاريخ، وافتتاح المخزون والجرد من قيود المخزون المؤرخة، وأثر التحويلات والمنشأ القديم الناقص. لا تُعرض تكلفة أو قيمة صفر كأنها مثبتة عندما لا توجد أدلة. لا نعيد فتح FISC-001 المقبول تاريخيًا دون ارتداد مثبت.
- 06:00: عمل 3 وكلاء فرعيين بمهمات منفصلة وانتهوا. الجدول المؤكد كل ساعتين 08، 10، 12، 14، 16 عدن، لا عملية دائمة بين الاستئنافات. المسؤول التالي dot: إغلاق مسار التقدير التاريخي الآمن قبل تعميمه، ثم تتبع #50 ومهلة Flutter حسب القدرة.

## خطوط التقدم والمقامات
A: سجل العيوب ██████░░░░░░░░░░░░░░ 9/28. على المرشح النهائي غير المتحقق: الترجمة/المعمارية ░░░░░░░░░░░░░░░░░░░░ 0/2؛ المالية ░░░░░░░░░░░░░░░░░░░░ 0/4؛ PERF ░░░░░░░░░░░░░░░░░░░░ 0/1؛ بوابات الترقية ░░░░░░░░░░░░░░░░░░░░ 0/12؛ حالات المتصفح الأصلية ░░░░░░░░░░░░░░░░░░░░ 0/18؛ الترقية الموقعة ░░░░░░░░░░░░░░░░░░░░ 0/5. لا يلغي ذلك أي قبول تاريخي بنطاقه.
B: مهارات #57 موجودة ████████████████████ 10/10، التحقق الهيكلي ████████████████████ 10/10. المراجعة الرسمية والتطبيق الكامل NOT_MEASURED. PR20 CI ████████████████████ 10/10، PR30 CI ██████████████████░░ 10/11. CI المرشح الموحد NOT_ESTABLISHED. قبول Android المالي ░░░░░░░░░░░░░░░░░░░░ 0/2؛ Hybrid الحقيقي ░░░░░░░░░░░░░░░░░░░░ 0/2؛ تطابق الأداء المالي ░░░░░░░░░░░░░░░░░░░░ 0/6؛ السرعة ░░░░░░░░░░░░░░░░░░░░ 0/6؛ preflight المرشح ░░░░░░░░░░░░░░░░░░░░ 0/5؛ Profile الفعلي NOT_MEASURED.
C: #50 السعر ░░░░░░░░░░░░░░░░░░░░ 0/1؛ #51 البساطة ░░░░░░░░░░░░░░░░░░░░ 0/1؛ #52 التجمّد ░░░░░░░░░░░░░░░░░░░░ 0/1؛ #53 QA ░░░░░░░░░░░░░░░░░░░░ 0/1؛ #54 المنتج الدولي ░░░░░░░░░░░░░░░░░░░░ 0/1؛ #56 الإطار ░░░░░░░░░░░░░░░░░░░░ 0/1؛ الإجمالي ░░░░░░░░░░░░░░░░░░░░ 0/6. مهلة Flutter منفصلة ░░░░░░░░░░░░░░░░░░░░ 0/1.
D: الشاشات، المسارات، الأزرار، إجراءات المستخدم، عمليات الأعمال، الوحدات، حالات المحاسبة، CRUD، الأمان، إعدادات الواجهة وإجمالي العيوب: NOT_MEASURED. نطاق الانحدار المحلي ████████████████████ 87/87؛ العائق المؤرخ 0/2 منفصل لأن الغرض مغاير. تصحيحان محليان بمراجعة منفصلة لهذه الجولة، لا إغلاق بوابة.
E: طلب #59 مسودة، دمج الحملة 0، جرد طلبات الدمج العام غير متحقق في هذه الجولة، رأس التكامل النهائي غير قائم. أهلية main والإنتاج وGoogle Play NO-GO. الوزن الإجمالي NOT_CALCULATED.

## المسارات العشرة
1. اختبار المصدر والتقارير المالية: الرأس مثبت ولم يُدمج؛ لا مرشح موحّد نهائي.
2. CAT-PRICE-001: حماية السعر اليدوي نُفذت، حقول الشراء الافتراضية وإعادة فتح سطر من الخادم لم تُغلق.
3. سلامة المحاسبة: آخر شراء مُقيّد بالتاريخ؛ التكلفة والمتوسط التاريخيان يفشلان في الحالتين.
4. تجربة المستخدم والتجمّد: لم يُختبر تجمّد Android أو IME/Back.
5. Home Hybrid والأداء: مهلة Flutter وقياس Profile الفعلي مفتوحان.
6. النسخ والاستعادة: اختبارات استعادة محلية ضمن الحزمة؛ لا اعتماد جهاز جديد.
7. الوظائف وCRUD: حالات CRUD محلية ضمن الحزمة؛ الجرد الشامل لم يُقَس.
8. التقارير والجودة العالمية: إصلاحات تصدير وصفوف الموردين السابقة محفوظة؛ لا قبول PDF فعلي جديد.
9. QA المنتج: 87/87 محليًا؛ لا CI لهذا الرأس أو اعتماد المتصفح الأصلي.
10. الإصدار والترقية الموقّعة: لا توقيع أو نشر؛ مصفوفة المرشح الموقّع غير منفّذة.
المقامات التفصيلية لكل مسار NOT_MEASURED. لا بيانات أداء اصطناعية.

## Commands and integrity
- Web/Hybrid: npm run build, npm run build:hybrid; no signing.
- Targeted: env -u NASQO_SQLITE_PATH NODE_ENV=test node --test --test-reporter=tap tests/inventory-last-purchase-cutoff.test.mjs; node --test --test-reporter=tap tests/invoice-manual-unit-price.test.mjs.
- Exact combined: env -u NASQO_SQLITE_PATH NODE_ENV=test node --import tsx --test --test-reporter=tap tests/invoice-manual-unit-price.test.mjs tests/inventory-last-purchase-cutoff.test.mjs tests/inventory-report-grouping.test.mjs tests/erp-stock-sale-journal.test.ts tests/erp-posting-boundaries.test.ts tests/report-row-pagination.test.mjs tests/report-output-outcome.test.mjs tests/qa-report-serialization.test.ts tests/balance-sheet-inventory-estimate.test.mjs tests/balance-sheet-inventory-currency.test.ts tests/local-backup-default-policy.test.mjs tests/unified-sqlite-download-result.test.mjs tests/reference-account-manager-paging.test.mjs tests/catalog-sale-prefill-policy.test.mjs tests/fiscal-restore-boundaries.test.mjs tests/erp-financial-read.test.ts tests/erp-crud.test.ts tests/restore/web-restore-fx.test.mjs tests/inv-001-exact-valuation.test.ts.
- Residual: same earlier historical-cutoff-probe.mjs with exact candidate in ./repo.
```
2026-12-13T06:06:40+03:00
v24.24.0
30d91f1b22b3fe8e93750f31221be951aed4c8cf1b31e84f9d05bce61b716621  last-purchase-cutoff-before.tap
f0650be6c859ecf45ef990382a886da9bd5b70e38cd69159369ae6731a9b6deb  last-purchase-cutoff-after.tap
82347b8d01c918c78fe303550ff73085423ae6a51fb04ea477defe894ed2db1f  last-purchase-cutoff-regression.tap
253fcde48adb3675cfb35474b186f9f20d957e13cde7b482ec7753f76ee483c3  invoice-manual-unit-before.tap
4412d0a8bcb8528b944ff0fc0b8002af82492affa05116e1b4fbfa6d8663788a  invoice-manual-unit-after.tap
0d86fd50247ef190cd17a08480ffbce94f699a92db50b87c9a777cd77c35b89e  nas06-regression.tap
41ab79d5f4dd09bda91203ba6b2bd84f2230fc7c9d03cf5e55981ab0d1bb373c  nas06-web.log
011f32ec8d4922f30ed659abd37bfb9a9aca3af816684ec71cd578bbf1c69d3e  nas06-hybrid.log
1a2e169ba04ad5060f61bb238308e08de02da8f452cd7adce80ea9ad45289ab4  nas06-historical-residual.tap
828a0a505a3ad348324f6e21eee536cce1ee560762e615b80acea132b39c7d06  nas06-catalog-regression.tap
last-purchase-cutoff-before exit=1
last-purchase-cutoff-after exit=0
last-purchase-cutoff-regression exit=0
invoice-manual-unit-before exit=1
invoice-manual-unit-after exit=0
nas06-regression exit=0
nas06-web exit=0
nas06-hybrid exit=0
nas06-historical-residual exit=1
nas06-catalog-regression exit=0
```
