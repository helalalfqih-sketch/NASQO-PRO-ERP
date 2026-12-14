import type { LocalBackupSaveResult } from "./localBackupOutcome.ts";

export type BackupSaveAcknowledgment = LocalBackupSaveResult | void;
export type BackupSaveTarget = "local" | "cloud";

/** Presentation only: a resolved promise is not evidence that a file was saved. */
export function backupSaveFeedback(value: unknown, target: BackupSaveTarget = "local") {
  if (value === "saved") return { kind: "saved", close: true, success: true, message: "" } as const;
  if (value === "requested" && target === "local") return {
    kind: "requested", close: true, success: false,
    message: "طُلب التنزيل. تحقّق من تنزيلات المتصفح.",
  } as const;
  if (value === "cancelled") return {
    kind: "cancelled", close: false, success: false, message: "أُلغي الحفظ. يمكنك إعادة المحاولة.",
  } as const;
  return { kind: "uncertain", close: false, success: false,
    message: "لم يُؤكَّد حفظ النسخة. تحقّق من الوجهة قبل إعادة المحاولة." } as const;
}
