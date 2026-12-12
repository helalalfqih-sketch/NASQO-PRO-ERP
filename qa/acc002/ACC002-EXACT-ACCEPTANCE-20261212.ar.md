# NASQO PRO ERP — ACC-002 Independent Exact Monetary Acceptance

**تاريخ التقرير:** 12 ديسمبر 2026، Asia/Aden  
**الدور:** ACC_002_VALIDATION_OWNER — مستقل عن تنفيذ المحاسبة  
**المصدر المطابق:** `7bbc553463d089e9a20841448ead077b9b8c2f5a` — PR #20 ما زال Draft.  
**فرع الأدلة:** `evidence/gpt-acc002-exact-equivalence-20261212-gpt6`  
**التشغيل الناجح:** [GitHub Actions 49011134974](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011134974) — HEAD الأدلة `875848629e4c8f3b0b3a13ec4726221361291c54`.  

## نتيجة التنفيذ والمصدر

- تشغيل واحد ناجح على المصدر المتطابق مع PR #20، وعليه سبعة ملفات اختبارات وأدلة فقط دون أي تغيير بمصدر التطبيق. فحص Git `git merge-base --is-ancestor` وallowlist للفرق كان PASS.
- **Web/Server + Web client:** 5/5 tests PASS. تشمل تشغيل واجهات المال الفعلية، وعمليات SQLite التاريخية، ونسخ JSON، والاستعادة مع إعادة فتح القاعدة، وتحليل رموز JSON الخام، ورفض إدخال غير دقيق دون تبديل السجلات.
- **Flutter Native FFI:** 2/2 tests PASS. تشمل حسابات `NativeReportDecimal`، ودوال الفحص `NativeFinancialNumbers`، وسجل SQLite الحقيقي الاصطناعي، واستعادة النسخة الأصلية، و`HybridReadOnlyProtocol.handle` الذي يرفض الرقم الخاسر للدقة قبل استدعاء الكتابة.
- **مقارنة خارجية:** Python `decimal.Decimal` بدقة سياق 100 رقم و`ROUND_HALF_UP` — 12 متجهًا × 3 مسارات = **36/36 PASS**. الحساب المرجعي لا يستخدم float.
- **نتيجة نهائية للعملية:** SUCCESS، صفر إخفاقات في التشغيل الأخير؛ لم يُنفذ Android WebView مثبّت على محاكي/هاتف ضمن هذه الجولة.

## مصفوفة الأجزاء النقدية المتوقعة والفعلية

كل القيم التالية وحدات صغرى صحيحة وفق مقياس 2. قورنت فعليًا كل قيمة بأصل Python Decimal المستقل؛ ولذا يتساوى العمود الفعلي في المسارات الثلاثة مع العمود المتوقع.

| الحالة | المدخلات النصية الأصلية | المتوقع (minor units) | Web Server | Web Client | Flutter FFI |
|---|---|---:|---:|---:|---:|
| جمع 0.1 + 0.2 | `0.1`, `0.2` | 30 | 30 | 30 | 30 |
| طرح 0.1 − 0.3 | `0.1`, `0.3` | −20 | −20 | −20 | −20 |
| تجميع ثلاث قيم | `0.1`, `0.2`, `0.3` | 60 | 60 | 60 | 60 |
| تقريب نصف موجب | `1.005` | 101 | 101 | 101 | 101 |
| تقريب نصف سالب | `-1.005` | −101 | −101 | −101 | −101 |
| كمية كسرية × سعر عالي الدقة | `1.125`, `12.3456` | 1389 | 1389 | 1389 | 1389 |
| ضرب قيمة سالبة | `-1.005`, `2` | −201 | −201 | −201 | −201 |
| سعر صرف تاريخي صغير | `100000`, `0.00001` | 100 | 100 | 100 | 100 |
| تحويل عملة بنصف جزء | `2.5`, `3.75` | 938 | 938 | 938 | 938 |
| القسمة 1/8 | `1`, `8` | 13 | 13 | 13 | 13 |
| القسمة −1/8 | `-1`, `8` | −13 | −13 | −13 | −13 |
| ضرب تاريخي عالي الدقة | `1234.56789`, `0.00001` | 1 | 1 | 1 | 1 |

**ملاحظة نطاق:** التقريب يتم عند النقطة المحددة في العقد، ويظل الرقم التاريخي متعدد المنازل محفوظًا دون تقريب مسبق عند القراءة والاستعادة. لا تدل هذه المصفوفة على أن Native يملك سقف المبالغ نفسه الموجود على Web؛ اختُبر حدّ الأجزاء الآمنة في Web وحدّ Native الموثق كلٌّ على حدة.

## مطابقة SQLite والاستعادة والتسلسل

- Web: أُدخلت بيانات تاريخية اصطناعية عبر `mergeLegacyMasterRows` و`postLegacyEntryRows` إلى SQLite حقيقي، ثم أُجري `exportWorkspaceJsonBackup` و`restoreUnifiedJsonBundle` مع مقارنة `captureWorkspaceSnapshot.sha256` قبل الاستعادة وبعدها وبعد إغلاق وإعادة فتح قاعدة البيانات. تحققت المحافظة على `opening_balance=12.3456`، و`credit_limit=0.123456789`، و`avg_cost=0.123456789`، و`exchange_rate=0.00001`. تجربة استعادة لقطة أُعيد حساب بصمتها مع قيمة مالية غير قابلة للقبول رُفضت دون تغيير السجل.
- Flutter FFI: نُفّذت `LocalAccountCommands.save` و`LocalMasterCatalog.saveCurrency` على قاعدة SQLite اصطناعية بالحدود المدعومة، وتحققت قيمة `creditLimit=0.123456789` وسعرا العملة التاريخيان `0.00001` و`0.00002` بعد `LocalBackupRestore`. تطابقت بايتات النسخة قبل الاستعادة وبعدها، وكانت `PRAGMA integrity_check` = `ok` ولم توجد أخطاء مفاتيح أجنبية.
- Hybrid: في Web تم رفض ردّ يحمل رمزًا عدديًا خامًا يفقد الدقة مع قبول النص الدقيق، وفي Flutter `HybridReadOnlyProtocol.handle` رُفضت قيمة `12.5000000000000001` قبل أي استدعاء كتابة إلى SQLite؛ عدد الاستدعاءات **0**، والنسخة الأصلية لم تتغير. هذه تجربة Native FFI داخل المضيف، **وليست** اختبار WebView مثبتًا على Android.

## الأدلة الخام والبصمة

[أثر ACC-002 الكامل من GitHub Actions](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011134974/artifacts/16632616696) — artifact `16632616696`، SHA-256 ZIP:
`e86dee41ad2c97d9e579f51c09ecc65dd51515229cd0158b88d38602ef9fa204`.

الملفات داخل الأرشيف: `web-results.json`، `native-results.json`، `independent-numeric-matrix.json`، سجلات الاختبارات و`SHA256SUMS`. تبقى هذه الأدلة الخام مرجعًا قبل أي إغلاق نهائي؛ أُضيفت مصفوفة مقارنة نصية دائمة إلى فرع الأدلة لأن ملفات GitHub Actions تنتهي صلاحيتها.

**التشغيل الأول:** [49011025249](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011025249) فشل بسبب اسم عملة تجريبية غير مدعومة في `LocalMasterCatalog`، وليس بسبب اختلاف حسابي. غُيّرت عينة الاختبار وحدها إلى `دولار / USD`، ثم نجحت جميع التأكيدات نفسها على `8758486`. لم تُعدّل سياسة العملات أو محرك الحسابات أو أي ملف إنتاجي.

## تقييم الشروط الأصلية

| الشرط | حالة الإثبات في هذه الجولة |
|---|---|
| EXACT_DECIMAL_ARITHMETIC | PASS — 36/36 ضمن المتجهات |
| SAFE_INTEGER_BOUNDARIES | PASS — Web وحدود Native كلٌّ بحسب العقد |
| OVERFLOW_REJECTION | PASS — حالات حدية نصية مختبرة |
| DOCUMENTED_ROUNDING | PASS — نصف موجب وسالب |
| CURRENCY_CONVERSION | PASS — معدلات اصطناعية بما فيها 0.00001 |
| HIGH_PRECISION_HISTORICAL_VALUES | PASS — ملفات اصطناعية محددة Web وFlutter |
| IMPORT_SERIALIZATION_RESTORE_EQUIVALENCE | PASS — نطاق عمليات SQLite وJSON والنسخ المذكورة |
| INSTALLED_ANDROID_WEBVIEW_FINANCIAL_PARITY | NOT TESTED على هذا SHA |
| REAL_PRIVATE_HISTORICAL_COMPATIBILITY | غير متاح — لا يجوز ادعاء قبوله |
| ORIGINAL_FULL_CONTRACT_ALL_AUTHORITATIVE_BOUNDARIES | PARTIAL — التغطية المنشورة لا تثبت الحصر الكامل |

## القرار وتسليم المسؤولية

**ACC-002 = PARTIAL / NOT PERMANENTLY CLOSED.**

نجحت جميع اختبارات الدقة الجديدة، ولم يُرصد خلل في المحرك الإنتاجي ضمنها. لم يُثبت تنفيذ مسار المحاسبة التكاملي الكامل داخل Android WebView المثبّت ولا توافق ملفات العملاء التاريخية الخاصة التي قد تكون إلزامية للعقد النهائي. لا يُسمح باستخدام نجاح متجهات FFI كدليل شامل على منصة Android الفعلية.

**المسؤول التالي:** مالك التكامل/المحاسبة لتقديم أدلة Android/Hybrid الفعلية والملفات التاريخية المصرّح بها إن توفرت؛ ثم المراجع المستقل ومالك السجل لإصدار قرار الإغلاق. لا يلزم تصحيح لشفرة المحاسبة نتيجة هذه الجولة؛ تصحيح عينة الاختبار فقط تم وتحقق.

**اسم الوكيل:** ChatGPT GPT-6  
**اسم المحادثة:** UNVERIFIED  
**الدور:** ACC_002_VALIDATION_OWNER  
**المشروع:** NASQO-PRO-ERP  
**الفرع:** `evidence/gpt-acc002-exact-equivalence-20261212-gpt6`  
**المصدر الفعلي:** `7bbc553463d089e9a20841448ead077b9b8c2f5a`  
**رأس CI المتحقق:** `875848629e4c8f3b0b3a13ec4726221361291c54`  
**الأوامر الفعلية:** `npm ci`، `npm run check:runtime`، `node --import tsx --test`، `flutter pub get`، `flutter test -r expanded`، `python3 qa/acc002/verify-cross-platform.py`، `sha256sum`  
**الاختبارات:** 5 Web و2 Flutter PASS؛ و36 مقارنة معيارية PASS  
**القبول:** PARTIAL / NOT CLOSED  
**الإنتاج:** NO-GO  
**التاريخ:** 2026-12-12، 21:38 بتوقيت Asia/Aden (18:38 UTC وقت التشغيل).
