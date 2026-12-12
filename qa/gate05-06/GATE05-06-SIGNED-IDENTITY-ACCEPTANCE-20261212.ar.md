# NASQO PRO ERP — GATE-05 / GATE-06: تقرير هوية APK وشهادة التوقيع

**المراجِع:** ChatGPT GPT-6 — ANDROID_ARTIFACT_IDENTITY_REVIEWER
**المشروع:** `helalalfqih-sketch/NASQO-PRO-ERP`
**فرع الأدلة:** `evidence/gpt-gate05-06-final-20261212-2208`
**المصدر المبدئي:** PR #20، SHA `7bbc553463d089e9a20841448ead077b9b8c2f5a` (Draft ولم يُجمَّد مرشحًا نهائيًا).
**الوقت المرجعي:** 12 ديسمبر 2026، Asia/Aden.

## العقد الأصلي ومصدر هوية الموقّع

- المعايير: `scripts/release_gates.py`، `scripts/release_gate_contract.py`، وسجل `docs/audits/DEFECT-REGISTRY.md` على `docs/production-readiness-audit`.
- packageId المعتمد: `com.indexesstore.nasqo_pro_erp`.
- شهادة التوقيع التاريخية المعتمدة: `649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197` وفق الثابت `EXPECTED_CERT_SHA256` على SHA المصدر المذكور.
- المراجع المطلوبة: `1138, 1141, 1170, 1187, 1199`. شرط GATE-05: `versionCode > 1199`، أي **1200 على الأقل**.
- شرط GATE-06: ينجح `apksigner verify --verbose --print-certs` على البايتات الحقيقية، ويكون الموقّع واحدًا والشهادة مطابقة للبصمة المرجعية، مع رفض التمثيل الملتبس أو المكرر.
- التشغيل التاريخي [49000133317](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317) تحقق من بايتات APK الخمسة وشهادة كل ملف ونتيجة `aapt`؛ الأرشيف [16627651583](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317/artifacts/16627651583)، SHA-256 وفق GitHub: `4bb8fc4273d7598701f5d05fea1af4e80c4e9744716d2a419424ebc7c2430b33`.
- التشغيل الموقّع الأقدم [48642289825](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48642289825) تحقق من إصدار `1264` على مصدر `b915daee8c60847024c6c44fae27d9bffce4d733` **فقط**، ولا يثبت هوية APK جديد على PR #20.

## نتائج APK الحالي

**لا يوجد في الأدلة المفحوصة ملف APK موقّع ومعتمد على مصدر نهائي مجمّد، ولا بيان تفويض ربطه بذلك المصدر.** لذلك لا توجد نتائج فحص بايتات جديدة لـ GATE-05 أو GATE-06.

| قياس المرشح الحالي | النتيجة |
|---|---|
| مصدر إصدار نهائي معتمد ومجمّد | NOT EVIDENCED |
| مسار APK الموقّع المعتمد | NOT PROVIDED |
| SHA-256 للبايتات الحالية | NOT MEASURED |
| RAW-AAPT-BADGING.txt | NOT PRODUCED |
| RAW-APKSIGNER-VERIFY.txt | NOT PRODUCED |
| versionCode الفعلي | NOT MEASURED |
| signer count / certificate الحالي | NOT MEASURED |
| GATE-05 | BLOCKED / NOT CLOSED |
| GATE-06 | BLOCKED / NOT CLOSED |

ملفات Debug أو إصدار موقّع قديم لا تعوّض هذه القيم الحالية. لا تؤكد البصمة التاريخية وحدها استمرار توقيع الإصدار الجديد.

## الإجراء الجاهز للتحقق دون توقيع

حُفظ برنامج `qa/gate05-06/verify_current_signed_apk.py` الذي يقرأ APK موجودًا أصلاً، وينفذ `aapt dump badging` و`apksigner verify --verbose --print-certs` ويحسب SHA-256، دون الوصول إلى مفاتيح أو إجراء توقيع.

عند استلام APK من مالك الإصدار يجب تقديم **بيان موافقة منفصل** يحدد SHA المصدر النهائي، وSHA-256 للـAPK، وتشغيل البناء الموقّع، ومعرّف الأرشيف، واسم مالك الموافقة، ورابط الموافقة في GitHub. يوجد قالب غير معتمد في `qa/gate05-06/OWNER-APPROVAL-TEMPLATE.json` بقيم `null` و`false`؛ لا يتحول إلى موافقة إلا بتصرف صاحب الصلاحية، ويظل على المراجع فحص صحة الرابط والبيانات مستقلًا.

```bash
set -euo pipefail
SDK_ROOT="$ANDROID_HOME"
AAPT="$(find "$SDK_ROOT/build-tools" -name aapt -type f | sort -V | tail -n 1)"
APKSIGNER="$(find "$SDK_ROOT/build-tools" -name apksigner -type f | sort -V | tail -n 1)"
test -x "$AAPT" && test -x "$APKSIGNER"
python3 qa/gate05-06/verify_current_signed_apk.py \
  --apk "[approved-signed-apk-path]" \
  --approval "[owner-approved-provenance-json]" \
  --source-sha "[owner-approved-final-source-sha]" \
  --aapt "$AAPT" --apksigner "$APKSIGNER" \
  --output-dir "[isolated-evidence-directory]"
```

في حالة APK حقيقي معتمد، تشمل المخرجات `RAW-AAPT-BADGING.txt` و`RAW-APKSIGNER-VERIFY.txt` و`APK-SHA256.txt` و`GATE05-06-RESULT.json` و`SHA256SUMS`. إذا لم يتوفر APK أو كانت الهوية غير متوافقة، تتوقف الأداة برمز فشل وتحتفظ بحالة عدم القبول. يُسجَّل داخل ملف النتيجة أن صحة **هوية مصدر الموافقة نفسها** لم تُصادق آليًا (`approvalProvenanceExternallyAuthenticated=false`) حتى يثبتها مراجع مستقل.

## التحقق الجديد من أداة التدقيق

- [GitHub Actions 49013928410](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49013928410) **SUCCESS**، و`11/11` اختبارًا اصطناعيًا لوظائف الحماية والرفض.
- تغطي الاختبارات: `versionCode <=1199`، package خاطئ، شهادة غير معتمدة أو متعددة الموقّعين، تنسيق شهادة غير صالح، APK hash مختلف، manifest تفويض ناقص، وغياب ملف APK.
- إثبات عدم وجود ملف حقيقي: تعيد الأداة `NOT_ACCEPTED` والرمز 2، دون إنشاء ملفات `RAW-AAPT` أو `RAW-APKSIGNER` مضلِّلة.
- الأرشيف [16633955414](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49013928410/artifacts/16633955414)، SHA-256 وفق GitHub: `7da27f3d9b49e7e3227771be51db252f4348d8157580535c9afc957074553d67`.
- هذا إثبات لصحة أداة التحقق السلبية **وليس** إثباتًا جديدًا من بايتات APK موقّع.

## قرار الاستقلال والتسليم

- **GATE-05: BLOCKED** — لا توجد بايتات APK موقعة معتمدة لاستخراج package/versionCode والـSHA منها.
- **GATE-06: BLOCKED** — لا توجد بايتات APK موقعة معتمدة لإثبات نجاح `apksigner` ووحدانية شهادة الموقّع الحالي.
- **الإغلاق الدائم الجديد: 0/2. قرار الإنتاج: NO-GO.** السجل الرسمي لم يُعدّل.
- **المسؤول التالي:** مالك التكامل لتجميد SHA نهائي، ثم مالك الإصدار الموقّع لتوفير ملف معتمد دون أي مشاركة لمفاتيح، ثم مراجع هوية مستقل ومالك سجل العيوب لتقرير الإغلاق.

**الإسناد:** ChatGPT GPT-6؛ المحادثة UNVERIFIED؛ الدور ANDROID_ARTIFACT_IDENTITY_REVIEWER؛ المصدر `7bbc553463d089e9a20841448ead077b9b8c2f5a`؛ إجراءات التنفيذ: GitHub API، قراءة عقود الإصدار، إنشاء Python verifier واختبارات Unittest وCI؛ الاختبارات الجديدة: 11/11 PASS؛ اختبارات APK حالي: NONE؛ لا توقيع ولا أسرار ولا دمج ولا نشر ولا تعديل بيانات إنتاج؛ 2026-12-12، Asia/Aden.
