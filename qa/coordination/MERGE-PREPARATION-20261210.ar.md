# NASQO-PRO-ERP — جرد أعمال 9–10 ديسمبر 2026 وتجهيز التكامل
الحالة: PREPARED FOR INTEGRATION REVIEW / NO-GO TO MERGE MAIN OR RELEASE.
الفترة بتوقيت Asia/Aden. هذه وثيقة أدلة وتنسيق فقط؛ ليست تطبيقًا مدمجًا أو قبولًا مستقلًا.

## 1. المرشحات المثبتة
| المرجع | SHA | الالتزامات / الملفات مقابل main |
|---|---|---|
| main | f892da0b4320abae75588eacc619a8e36c1cfffb | baseline |
| PR #11 agent/erp-complete-system | 678830831d77c85a81949524e9ec92bdc1d388e4 | 20 / 44 |
| PR #13 agent/quality-recovery-20261209 | 4f2487da193850c78eb4fec896b9bf01a061feba | 43 / 81 |
| PR #12 fix/signed-upgrade-recovery | f0d00d810e07c5b966ddc1293fbc06bda574d04e | 12 / 17 |
| السجل docs/production-readiness-audit | e528063ef34981abce55defc04b10caba2ec255d | 28 معرّف عيب ثابت |
| Merge base of PR13 and PR12 | c00e594f22ef7aa10e7333d92f85e25bcafa0e9e | أربعة التزامات ترقية مشتركة |

PR13 يحتوي تاريخ PR11 كاملًا (ahead 23, behind 0). PR12 مقابل PR13: diverged؛ ثمانية التزامات خاصة بـPR12 و39 خاصة بـPR13. لا تدمج PR11 منفردًا ولا تكرر الالتزامات المشتركة. جميع الطلبات الثلاثة Draft وغير مدمجة.
تعرض API الفروع المقروءة، ومنها main، protected=false؛ الحماية هنا شرط تشغيلي وليس ادعاء قفل تقني.

## 2. الجرد الفريد
من مقارنة GitHub main مع فروع التنفيذ والسجل وفروع الأدلة المحددة، مع إزالة SHA المكرر واستخدام تاريخ committer بتوقيت عدن:
| اليوم | فروع المرشحات | الأدلة والتوثيق | الإجمالي |
|---|---:|---:|---:|
| 2026-12-09 | 26 | 20 | 46 |
| 2026-12-10 | 5 | 30 | 35 |
| الإجمالي قبل هذه الوثيقة | 31 | 50 | 81 |

كانت اللقطة الأولى 80 التزامًا، ثم ظهر الالتزام الجديد Codex fa5cbd4939862f1927c2ac0379ce47395aadf804 اليوم. لا تُعد هذه أعداد عيوب مغلقة، ولا تشمل العمل المحلي غير المرفوع.

### التزامات PR13 اللاحقة لـPR11 (23)
- cb932c1, ded8e02, eca43e0, c00e594: أساس الترقية والتحقق وبوابات fail-closed؛ مشتركة مع PR12.
- f5bb66c: دمج Home والمحاسبة مع أساس استعادة الترقية لأغراض QA.
- 53f74c1, 484b410: حدود الأعداد الدقيقة وعقد أخطاء القيود.
- 34207e7, 881638d: قواعد النص المالي وحدود الفواتير والقيود والتحويلات والحسابات والعملات والكتالوج.
- 70f98d2, 991aa76: استعادة النسخ والاستيراد التاريخي مع حفظ أسعار الصرف الصحيحة.
- 899a51f, 56c517e, fa015bd: حماية raw JSON وlegacy HTTP وتصحيح عقد upload-init الاختباري.
- 5c3111f, 1b5b599: رفض معاملات WAC غير الصالحة ذريًا وحفظ minor units في القيود والتقارير؛ لا يغلق INV-001.
- abfcc2f: النسخ والـbridge والتقارير والتسلسل.
- 03ace7f, 18bcf91: baseline native المالي الفاشل ثم تصحيح الحدود والدقة.
- 9a88e7e, 517b123: دقة الدخل وVAT وDTOs التقارير دون تعطل الشاشات.
- 14a244c, 4f2487d: رفض nonfinite عند التصدير والتجميع الدقيق لملخص الحساب والتقريب عند العرض فقط.

### التزامات PR12 الخاصة (8)
- fab4916: الهوية والشراء وحفظ البيانات.
- 12e04e0: ربط versionCode المرشح النهائي GATE-05.
- ddecfd5, 7a10346: شهادات التوقيع وتنسيقات apksigner والتحقق الصارم GATE-06.
- a351b6a, d8a3256: DATA-03 وأدلة Home وحشوات البيانات القابلة للتشغيل.
- db7906f: فصل حفظ بيانات الترقية عن catalog/CRUD المحلي.
- f0d00d8: فرض اختبارات سيناريوهات الترقية ضمن CI.

### فروع الأدلة والسجل (لا تدمجها كفروع كاملة)
| الفرع | الرأس | التزامات الأدلة الفريدة |
|---|---|---:|
| docs/production-readiness-audit | e528063 | 27 |
| evidence/account-summary-14a244c | 8db3710 | 2 |
| evidence/chatgpt-sync-4f2487d-20261210-150551 | 210c2e6 | 1 |
| evidence/document-output-14a244c | f6aeb15 | 8 |
| evidence/phase-a-9a88e7e | 742f248 | 2 |
| evidence/phase-a-14a244c | 09d530b | 1 |
| evidence/phase-a-18bcf91 | 73c6e45 | 3 |
| evidence/phase-a-517b123-serialization | 4b7eaf3 | 1 |
| evidence/phase-a-517b123 | 16884e1 | 2 |
| evidence/report-serialization-517b123 | 0a3b6d0 | 2 |
| evidence/codex-phase-a-4f2487d | fa5cbd4 | 1 |

حافظ على أرشيفات الأدلة والإخفاقات السابقة. انقل اختبارات الانحدار الدائمة فقط بعد مراجعة منفصلة إن لم تكن مدمجة؛ لا تنقل workflow تشخيصيًا مقيّدًا بمرشح قديم إلى CI الإنتاجية آليًا.

## 3. الفحص الفعلي للتكامل
قورنت دلتا كل فرع منذ c00e594: 76 ملفًا لـPR13 و17 لـPR12. الملف المتغير مستقلًا في الجانبين الوحيد:
.github/workflows/flutter-hybrid-preview.yml

Git blob SHA للقاعدة: 8523b61ef916710b9d71b7b4571a32c5fea4ccbb
PR13: 311da0a9b55c7319717c34559910cf7cdd2dcceb
PR12: 33b032da16849a5be90fa5aae10397624440420b

أُعيد تركيب كل نسخة نصيًا من القاعدة وGitHub diff ومطابقتها كاملة مع الملف المسترجع. أربع كتل تعديل من PR13 و26 من PR12، لا تداخل في نطاقات التعديل؛ الاتحاد النصي التجريبي حافظ على Home Android API30/36، اختبارات المال والتسلسل، اختبارات الترقية، signed-upgrade-gate، التحقق من هوية APK، reject-legacy-publication وإزالة upload-tested-release/publish-preview/publish-verified-candidate. بقي job قديم باسم export-play-signing-key في الملف؛ يجب إبقاء جميع مسارات تصدير مفاتيح التوقيع والنشر غير مفعلة وعدم تفويضها ضمن هذه المهمة. لا يدعي هذا فحص YAML أو git merge-tree أو CI أو اختبار المرشح المدمج.

## 4. مصفوفة القبول
| البوابة | الحالة المثبتة |
|---|---|
| Web CI PR13 48540212882 | SUCCESS |
| Flutter CI PR13 48540212893 | SUCCESS |
| تسليم المستندات API30 run 48548484053 artifact 16407811476 / API36 run 48544102748 artifact 16403503825 | PASS ضمن النطاق، قبول Dot موثق |
| APK المختبر | artifact 16403965734، SHA256 cead01719fc6c50515dc766e0861f9a2e9466a7f210bcd829594b60c72fb51d7 |
| Android الرفض المالي وSQLite restart على نفس المرشح | Codex run 48553699235 قيد التنفيذ عند القراءة، لا PASS مفترض |
| FX per-operation، التجميع المستقل، native restore | بانتظار إثبات القبول المطلوب |
| Web CI PR12 48544967264 | SUCCESS |
| Flutter CI PR12 48544967304 | SUCCESS؛ 38 اختبار Python و106 Flutter بحسب تسليم Antigravity |
| PR12 independent QA | غير مثبت نهائيًا |
| Signed upgrade على PR12 النهائي | 5/5 + gate مطلوبان بعد المراجعة وتفويض منفصل |
| المرشح المدمج | غير موجود؛ CI واختبارات القبول لم تنفذ عليه |
| INV-001 وما بعده | لا يبدأ قبل قبول ACC-001/002؛ باقي السجل غير مغلق |
| WEB-SEC-001 | عائق شرطي مستقل |
| Production / main merge | NO-GO |

المراجع:
- https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/13#issuecomment-7586634966
- https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/13#issuecomment-7587046561
- https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48553699235
- https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/12#issuecomment-7586119681

Google Play (حسب صفحة المستخدم، لا وصول مباشر): active internal 1.0.170/1170، 1149 و1163 مستبدلان. مصفوفة GitHub 1138/1141/1170/1187/1199؛ تحقق من تغطية 1149 و1163، وشهادة Play App Signing الفعلية مقارنة بشهادة APK الموزع عبر GitHub. لا تغيير للمفاتيح أو تسجيل بيانات إنتاجية. full acceptance الحالي مفروض على أحدث stable وprerelease؛ لا تدّع التغطية الكاملة لباقي الأساسات.

## 5. أمر تجهيز التكامل
الفرع المقترح لاحقًا: integration/nasqo-production-20261210، لا يُنشأ كفرع تنفيذ مدمج قبل قبول النطاق وتثبيت الملكية.
الخطوة المحلية غير المدمجة التي يستطيع Codex تنفيذها في مستودع مخول: git fetch origin main agent/quality-recovery-20261209 fix/signed-upgrade-recovery ثم التحقق من الثلاثة SHA. استخدم git merge-base للتحقق من علاقة الأجداد، ثم git merge-tree --write-tree --messages 4f2487da193850c78eb4fec896b9bf01a061feba f0d00d810e07c5b966ddc1293fbc06bda574d04e في بيئة معزولة. سجّل exit code وشجرة النتيجة والتعارضات؛ لا git push ولا دمج main. إذا تغير HEAD، أعد المقارنة بدل فرض SHA قديم. لا تستخدم استراتيجية ours/theirs لإسقاط تغييرات أي طرف. افصل Web وAndroid في الاختبارات، وافحص أن CI لا يتيح النشر تلقائيًا. لا تعد كتابة أو تكرار عمل المقبولين.

بعد قبول Phase A وPR12 المستقل وتفويض التكامل، ينشئ كاتب التكامل المخول مرشحًا جديدًا من PR13 المقبول ويضم PR12 المقبول مع حفظ نسب الالتزامات. تحقق من اختبارات الوحدة والتكامل وبوابات CI، وإعادة ربط الأدلة المتأثرة بنفس SHA/APK. لا تنقل قبول التوقيع أو المستندات إلى مرشح جديد تلقائيًا. لا merge main أو إصدار أو نشر قبل قبول جميع العوائق ذات الصلة وتفويض المالك. سجل العيوب يبقى 28 معرّفًا دون تغيير.

## Attribution
اسم الوكيل: ChatGPT — GPT-6.2
اسم المحادثة: Footer A/B Watch (التسمية السابقة؛ الاسم الفعلي الحالي غير متحقق)
الدور والمسؤولية: جرد وتنسيق وتجهيز دمج؛ لا كتابة لمصدر التطبيق
المشروع: NASQO-PRO-ERP
الفرع: evidence/merge-preparation-20261210 — وثيقة أدلة فقط
المراجعة: PR13 4f2487da193850c78eb4fec896b9bf01a061feba؛ PR12 f0d00d810e07c5b966ddc1293fbc06bda574d04e
الإجراءات المنفذة: جرد SHA والتاريخ والملفات وفروع الأدلة، مقارنة GitHub، محاكاة نصية ثلاثية للـworkflow، إعداد خطة الدمج
التغييرات المرفوعة: هذه الوثيقة فقط (SHA يثبت من سجل GitHub)
حالة التنفيذ: PARTIAL — PREPARED FOR INTEGRATION REVIEW
قرار القبول: NO-GO للدمج النهائي والنشر
المسؤول عن الخطوة التالية: Codex للاختبارات الجارية، Dot للقبول المستقل، Antigravity للترقية الموقعة؛ كاتب التكامل يحدد بتسليم حصري
تاريخ التقرير: 2026-12-10 — Asia/Aden
