// Treat provider text, database diagnostics and credentials as non-displayable.
// Preserve Arabic validation details, including identifiers, units and amounts.
const privateData = /https?:\/\/|\/data\/user\/|[\w.+-]+@[\w.-]+\.\w+|\bBearer\s|(?:token|password|api[-_]?key|authorization)["']?\s*[:=]/i;
const databaseDiagnostic = /SQLITE_|constraint failed|no such (?:table|column)|database is (?:locked|busy)|\b(?:insert\s+into|delete\s+from|select\s+.{1,60}\s+from|update\s+.{1,60}\s+set)\b/i;
const runtimeDiagnostic = /(?:\b\w{1,64}(?:Exception|Error)\b|Bad state:|Exception:|Error:|stack trace|unexpected token|network request failed|HTTP\s+\d{3}|internal server error|Firebase:)/i;
const legacy = new Map([
  ["Workspace mismatch", "تغيّرت مساحة العمل. افتح السجل من مساحة العمل الصحيحة."],
  ["Invalid settings", "راجع الإعدادات وتأكد من صحة الحقول قبل الحفظ."],
  ["Missing baseline", "تعذّر التحقق من رصيد المخزون الافتتاحي. راجع سجل الصنف."],
  ["Operation identity reused with different content", "تغيّرت بيانات العملية. راجع السجل المحفوظ قبل تكرار الطلب."],
  ["Historical backup review is read only", "معاينة النسخة للقراءة فقط. عُد إلى مساحة العمل قبل التعديل."],
  ["Failed to fetch", "تعذّر الاتصال بالخادم. تحقّق من الاتصال ومن حالة العملية قبل تكرارها."],
]);
const legacyDiagnostics = Array.from(legacy.keys(), message => message.toLowerCase());

export function arabicFeedback(
  value: unknown,
  fallback = "تعذّر تأكيد العملية. راجع السجل قبل إعادة المحاولة.",
): string {
  const text = typeof value === "string" ? value : value instanceof Error ? value.message : "";
  if (/[ء-ي]/.test(text) && !privateData.test(text) && !databaseDiagnostic.test(text) && !runtimeDiagnostic.test(text)) {
    // A provider may append its own English error to an Arabic action label.
    const lower = text.toLowerCase();
    if (!legacyDiagnostics.some(diagnostic => lower.includes(diagnostic))) return text;
  }
  // Recognize only exact legacy diagnostics (including well-known SDK wrappers).
  // Never translate arbitrary provider strings or their appended payloads:
  // those can contain personal identifiers, SQL, URLs or credential material.
  const normalized = text.trim().replace(/^(?:(?:Error|Exception|Bad state): )/, "");
  const known = legacy.get(normalized);
  // Log only the classification. The caller still owns the typed error/code.
  console.debug("[NASQO] Feedback", known ? "legacy" : "suppressed");
  return known ?? fallback;
}

export function isPositiveNotice(message: string): boolean {
  return /^(?:تم(?:ت)?\s+(?!رفض|إلغاء|الغاء|تجاهل|منع)|اكتمل\s|حُفظ|نُسخ|أُضيف|أُنشئ)/.test(message);
}
