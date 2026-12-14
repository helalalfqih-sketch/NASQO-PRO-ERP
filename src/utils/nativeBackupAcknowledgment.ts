/** Decode the backupWorkspace reply without treating an unknown outcome as cancellation. */
export function requireNativeBackupSaved(reply: unknown): boolean {
  if (reply !== null && typeof reply === "object" && !Array.isArray(reply) &&
      Object.prototype.hasOwnProperty.call(reply, "saved")) {
    const saved = (reply as { saved?: unknown }).saved;
    if (typeof saved === "boolean") return saved;
  }
  throw new Error("لم يُؤكَّد حفظ النسخة. تحقّق من الوجهة قبل إعادة المحاولة.");
}
