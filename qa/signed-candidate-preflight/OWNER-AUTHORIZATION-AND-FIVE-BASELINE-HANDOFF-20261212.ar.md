# NASQO-PRO-ERP — حزمة تفويض مرشح واحد موقّع للاختبار (دون توقيع)

## 1. القرار الحالي
**BLOCKED / NO-GO للتوقيع والنشر.** التكليف الحالي يصرّح بالتحضير غير المُتلف؛ لا يقدّم موافقة مستقلة على تشغيل التوقيع. لم أطلب مفاتيح، ولم أطّلع على قيم الأسرار، ولم أشغّل `workflow_dispatch`.

## 2. المصدر الجاري فحصه — ليس مرشحًا معتمدًا
- آخر تكامل متقدم مفحوص: [PR #30](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/30)، الرأس `a2c9a7d43b9ad9ad25207ec991d8ebc324734f97`، حالة Draft وغير معتمد كمرشح نهائي.
- الأساس [PR #20](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/20)، الرأس `7bbc553463d089e9a20841448ead077b9b8c2f5a`.
- PR #30 يضم ملفات PR #25–29 انتقائيًا ضمن عمله، لكنه لا يحتوي تلقائيًا على مسارات Hybrid اللاحقة PR #21–23 أو تحسين الذاكرة PR #33؛ المقارنة بين SHA #30 وSHA #23 تُظهر تفرعًا من PR #20.
- [CI الخاص بالتكامل](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49012576224) كان 10/11 SUCCESS ومهمة I18N/ARCH/ACC-001/Accessibility قيد التنفيذ عند فحص حالة هذه الحزمة؛ لا يُرقى إلى القبول النهائي.
- ما زال القبول المستقل المالي والمرجعي والأداء والتوقيع الحالي يحتاج متطلبات أصلية؛ لا يعادل نجاح CI الاعتماد الدائم.

## 3. سجل ملفات APK التاريخية المتحقق منها سابقًا
البيان الآلي الأساسي: `evidence/gpt-master-takeover-20261212:qa/master-takeover/release-baselines-verified.json`، Git blob `d784e47230bbe6aa968e06b3d0d29ac296050730`؛ تشغيل التحقق الفعلي السابق [49000133317](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317)، أرشيف `16627651583`.

| versionCode | Release | APK asset ID | SHA-256 للملف التاريخي |
|---|---|---|---|
| 1138 | android-v1138 | 793520080 | `24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350` |
| 1141 | android-v1141 | 795987491 | `79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361` |
| 1170 | android-preview-v1170 | 801512138 | `f242cfde445e0a2406cbeba4dde4c66340340cf0031270d25f0faa236d1aea37` |
| 1187 | android-preview-v1187 | 802306620 | `c9a90a9ad27fd029c868c7112489d2a82d8d974ad7b9c650a9f7254b7b74ac67` |
| 1199 | android-preview-v1199 | 802479450 | `848f8ffdee210d1c0ed04793479fa11ee07cda1a1fdedb558a7bc5b530b14d46` |

هوية الحزمة الإلزامية: `com.indexesstore.nasqo_pro_erp`. بصمة شهادة الموقّع التاريخي: `649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197`. نجاح تدقيق هذه الملفات القديمة لا يثبت هوية APK المرشح الجديد.

## 4. عقد الإصدار الفعلي في GitHub
- يوجد Workflow `.github/workflows/flutter-hybrid-preview.yml` في SHA #30، Git blob `60f702f5cc73aad03d2817e847b7aa6fd21ac0d7`، مع `workflow_dispatch` وخيار `signed_candidate` واختبارات `signed-upgrade-gate` وضابط رفض مسارات النشر القديمة.
- حالة `signed_candidate=true` **تتطلب حاليًا** `build_play_bundle=true` و`test_pending_purchase=true`. لذلك سينتج APK وAAB للاختبار، دون نشر، وليس APK وحده. يلزم تصريح منفصل يشمل إنشاء AAB أو مراجعة تصميم الـWorkflow بتفويض مستقل قبل تشغيله.
- رقم الإصدار الحقيقي لا يؤخذ من `flutter_app/pubspec.yaml` وحده، وهو الآن `1.0.0+1` في المصدر؛ Workflow يبنيه بالصيغة `1000 + GITHUB_RUN_NUMBER`. يجب التحقق من `aapt` لملف APK النهائي وأن `versionCode > 1199` دون تخمين رقم مسبق.
- سكربت الترقية `scripts/verify-android-release-upgrade.sh:53–59` ينسخ SQLite اصطناعية فوق قاعدة التطبيق المثبتة ويحذف WAL/SHM قبل `adb install -r`. هذا لا يتفق مع شرط **عدم استبدال قاعدة البيانات**. لا يُسمح باستخدامه كما هو في المصفوفة الحالية. يلزم إعداد سجلات اصطناعية من خلال واجهة الإصدار المثبّت أو إجراء أصيل لا يستبدل القاعدة.
- التوقيع يجب أن يتم داخل المسار المحمي الحالي بعد مراجعته، دون قراءة أو نسخ أو تصدير أو كشف مفاتيح التوقيع.

## 5. موافقة مالك المشروع المطلوبة على نحو منفصل
المطلوب تصريح مكتوب مرتبط **بمرشح SHA واحد كامل** فقط، ويشمل الحقول الآتية:

1. `APPROVED_IMMUTABLE_SOURCE_SHA = [exact 40-hex source commit]` مع إثبات توافق جميع مساهمات التكامل المقبولة واعتماد CI النهائي.
2. `SIGNED_TEST_ONLY = APPROVED` لإنشاء **مرشح اختبار واحد فقط** عبر Workflow موجود محمي ومُراجع، دون أية صلاحية للنشر.
3. `AAB_BUILD_IF_REQUIRED = APPROVED_OR_REJECTED` لأن Workflow الحالي يربط توقيع APK ببناء AAB؛ لا تتجاوز هذا القيد ضمنيًّا.
4. `PUBLICATION_DISABLED = TRUE`، مع `upload_tested_release = false` و`publish_verified_candidate = false` وعدم استدعاء مسار تصدير مفتاح التوقيع.
5. `APPROVED_EXISTING_SIGNER = fingerprint 649b5606...`؛ ممنوع استبدال شهادة أو إنشاء هوية توقيع جديدة.
6. `APPROVED_NON_REPLACING_SYNTHETIC_FIXTURE = [implementation and acceptance evidence]` لإنشاء السجلات قبل الترقية من داخل التطبيق المثبّت دون استبدال SQLite.
7. `AUTHORIZED_MATRIX_COORDINATOR = [one designated executor]` و`ISOLATED_EMULATORS = APPROVED`؛ ويشارك كل Shard **نفس** SHA-256 وArtifact ID للـAPK الواحد.

هذه الخانات طلب موافقة، **وليست موافقة صادرة**. لا يجوز ملؤها تلقائيًا من مجرد التكليف أو من أدوار الوكلاء.

## 6. شروط التحقق بعد التصريح — لا تنفيذ حالي
على المسؤول المعيّن وحده تشغيل Workflow محمي بعد إثبات استيفاء جميع الشروط. ثم تُفحص هوية المصدر الدقيقة في سجل التشغيل، وبصمة SHA-256 لملف APK الموقّع، وهوية الحزمة، و`aapt versionCode > 1199`، وشهادة `apksigner` مقابل البصمة التاريخية. يجب نشر Artifact ID واحد وبصمته للوكلاء المصرح لهم دون نشر إصدار أو تفريغ مفاتيح.

تُستعمل نفس الحزمة الموقّعة دون إعادة بناء في جميع حالات المصفوفة:
- [PR #40](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/40): Shard A — 1138 و1141.
- [PR #41](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/41): Shard B — 1170 و1187.
- [PR #42](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/42): Shard C — 1199.

لكل baseline: استرجاع الأصل مع التوقيع نفسه، إنشاء بيانات اختبار عبر التطبيق دون استبدال القاعدة، توثيق SHA للبيانات المحمية والـUID، تثبيت `adb install -r`، التحقق من قاعدة البيانات نفسها وحالة الـSQLite وميزان اليومية والمخزون والمستندات، تنفيذ معاملة مالية لاحقة، إعادة التشغيل والنسخ والاستعادة، ونشر سجلات وفحوص فردية. `0/5` مرشّح حاليًا؛ لا تُحتسب نتائج Debug أو مصفوفة 5/5 القديمة.

## 7. تسليم هذه الجولة
- البيان الآلي: `qa/signed-candidate-preflight/IMMUTABLE-CANDIDATE-MANIFEST-20261212.json`.
- اختبارات الأهلية غير الموقعة: `qa/signed-candidate-preflight/test_preflight.py`؛ نجاحها يعني صحة منع التوقيع عند فقدان الشروط، لا موافقة على توقيع فعلي.
- لا أعمال إنتاجية، ولا توقيع، ولا إنشاء APK، ولا استبدال بيانات، ولا نشر، ولا دمج.

**اسم الوكيل:** ChatGPT — GPT-6 | **المحادثة:** UNVERIFIED | **الدور:** Signed candidate non-signing preflight owner | **المشروع:** NASQO-PRO-ERP | **المراجعة الجاري فحصها:** `a2c9a7d43b9ad9ad25207ec991d8ebc324734f97` | **التوقيع:** NOT AUTHORIZED | **قرار الإنتاج:** NO-GO | **التاريخ:** 12 ديسمبر 2026 — Asia/Aden.
