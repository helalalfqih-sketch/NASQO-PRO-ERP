import { useLayoutEffect, useRef, useState } from "react";
import { KeyboardInput, useKeyboard } from "../mobile";
import { formatNasqoBackupFilename } from "../utils/backupFormat";
import { triggerHaptic } from "../utils/haptics";
import { arabicFeedback } from "../utils/arabicFeedback";
import { backupSaveFeedback, type BackupSaveAcknowledgment, type BackupSaveTarget } from "../utils/backupDialogFeedback";
import { useModalFocus } from "../hooks/useModalFocus";
import type { LocalBackupSaveResult } from "../utils/localBackupOutcome";
export type { LocalBackupSaveResult } from "../utils/localBackupOutcome";

interface BackupNameModalProps {
  open: boolean;
  onClose: () => void;
  onSaveLocal: (backupName: string, advancedProtection?: boolean) => Promise<LocalBackupSaveResult>;
  allowAdvancedProtection?: boolean;
  onSaveToGoogle: (backupName: string) => Promise<BackupSaveAcknowledgment>;
}
type Operation = { session: number; target: "local" | "protected" | "cloud" };

export function BackupNameModal({ open, onClose, onSaveLocal, allowAdvancedProtection = false, onSaveToGoogle }: BackupNameModalProps) {
  const keyboard = useKeyboard();
  const [name, setName] = useState("");
  const [savingTarget, setSavingTarget] = useState<Operation["target"] | null>(null);
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const session = useRef(0);
  const pending = useRef<Operation | null>(null);
  const dialogRef = useModalFocus<HTMLElement>(open);
  useLayoutEffect(() => {
    session.current++;
    pending.current = null;
    setSavingTarget(null);
    if (open) {
      setName(formatNasqoBackupFilename());
      setSaveError("");
      setSaveNotice("");
    }
    return () => { session.current++; pending.current = null; };
  }, [open]);
  if (!open) return null;

  const busy = savingTarget !== null;
  const trimmed = name.trim() || formatNasqoBackupFilename();
  const handleClose = () => {
    if (pending.current) return;
    keyboard.hide(); onClose();
  };
  const begin = (target: Operation["target"]): Operation | null => {
    if (pending.current) return null;
    const operation = { session: session.current, target };
    pending.current = operation; // Synchronous lock, before a second event/render.
    keyboard.hide(); setSavingTarget(target); setSaveError(""); setSaveNotice("");
    return operation;
  };
  const isCurrent = (operation: Operation) => pending.current === operation && operation.session === session.current;
  const finish = (operation: Operation, result: unknown, target: BackupSaveTarget) => {
    if (!isCurrent(operation)) return;
    const feedback = backupSaveFeedback(result, target);
    if (feedback.kind === "uncertain") setSaveError(feedback.message);
    else if (!feedback.close) setSaveNotice(feedback.message);
    if (feedback.success) triggerHaptic("success");
    if (feedback.close) onClose();
  };
  const release = (operation: Operation) => {
    if (isCurrent(operation)) { pending.current = null; setSavingTarget(null); }
  };
  const handleLocalSave = async (advancedProtection = false) => {
    const operation = begin(advancedProtection ? "protected" : "local");
    if (!operation) return;
    try {
      const result = await onSaveLocal(trimmed, advancedProtection);
      finish(operation, result, "local");
    } catch (error) {
      if (!isCurrent(operation)) return;
      triggerHaptic("warning");
      setSaveError(arabicFeedback(error, "تعذر حفظ النسخة المحلية؛ لم يكتمل الحفظ."));
    } finally { release(operation); }
  };
  const handleGoogleSave = async () => {
    const operation = begin("cloud");
    if (!operation) return;
    try {
      const result = await onSaveToGoogle(trimmed);
      finish(operation, result, "cloud");
    } catch (error) {
      if (!isCurrent(operation)) return;
      triggerHaptic("warning");
      setSaveError(arabicFeedback(error, "تعذر حفظ النسخة في Google Drive؛ لم يكتمل الرفع."));
    } finally { release(operation); }
  };
  return <div className="center-modal-layer" data-testid="backup-name-modal">
    <button type="button" className="center-modal-backdrop" disabled={busy} onClick={handleClose} aria-label="إغلاق اسم النسخة الاحتياطية" />
    <section ref={dialogRef} className="ref-dialog-card backup-name-modal" role="dialog" aria-modal="true" aria-labelledby="backup-name-title" aria-busy={busy}>
      <h2 id="backup-name-title">اسم النسخة الاحتياطية</h2>
      <label className="ref-outlined-input" htmlFor="backup-name-input">
        <span>اسم النسخة الاحتياطية</span>
        <KeyboardInput id="backup-name-input" data-testid="backup-name-input" disabled={busy} value={name} onChange={e => setName(e.target.value)} placeholder="أدخل اسم النسخة الاحتياطية" />
      </label>
      {saveError ? <p role="alert" className="reference-error" data-testid="backup-save-error">{saveError}</p> : null}
      {saveNotice ? <p role="status" data-testid="backup-save-notice">{saveNotice}</p> : null}
      <div className="ref-action-bar cols-3">
        <button type="button" className="ref-btn blue" disabled={busy} onClick={() => void handleLocalSave()} data-testid="backup-save-local-btn">{savingTarget === "local" ? "جارٍ الحفظ..." : "حفظ"}</button>
        {allowAdvancedProtection ? <button type="button" className="ref-btn purple" disabled={busy} onClick={() => void handleLocalSave(true)} data-testid="backup-save-protection-btn">{savingTarget === "protected" ? "جارٍ الحفظ..." : "خيارات التشفير"}</button> : null}
        <button type="button" className="ref-btn green" disabled={busy} onClick={() => void handleGoogleSave()} data-testid="backup-save-google-btn">{savingTarget === "cloud" ? "جارٍ الحفظ..." : "حفظ إلى جوجل"}</button>
        <button type="button" className="ref-btn purple" disabled={busy} onClick={handleClose}>إغلاق</button>
      </div>
    </section>
  </div>;
}
