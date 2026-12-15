export type LocalBackupSaveResult = "saved" | "requested" | "cancelled";

export function localBackupOutcomeText(result: LocalBackupSaveResult): string {
  switch (result) {
    case "saved": return "تم حفظ نسخة قاعدة البيانات";
    case "requested": return "طُلب تنزيل نسخة قاعدة البيانات. تحقّق من تنزيلات المتصفح.";
    case "cancelled": return "أُلغي الحفظ";
  }
}
