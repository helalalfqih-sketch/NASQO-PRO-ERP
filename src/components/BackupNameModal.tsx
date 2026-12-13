import { useEffect, useState } from "react";
import { KeyboardInput, useKeyboard } from "../mobile";
import { formatNasqoBackupFilename } from "../utils/backupFormat";
import { triggerHaptic } from "../utils/haptics";
import { arabicFeedback } from "../utils/arabicFeedback";

import type { LocalBackupSaveResult } from "../utils/localBackupOutcome";
export type { LocalBackupSaveResult } from "../utils/localBackupOutcome";

interface BackupNameModalProps {
  open: boolean;
  onClose: () => void;
  onSaveLocal: (backupName: string, advancedProtection?: boolean) => Promise<LocalBackupSaveResult>;
  allowAdvancedProtection?: boolean;
  onSaveToGoogle: (backupName: string) => Promise<void>;
}

export function BackupNameModal({
  open,
  onClose,
  onSaveLocal,
  allowAdvancedProtection = false,
  onSaveToGoogle,
}: BackupNameModalProps) {
  const keyboard = useKeyboard();
  const [name, setName] = useState("");
  const [savingCloud, setSavingCloud] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (open) {
      setName(formatNasqoBackupFilename());
      setSaveError("");
    }
  }, [open]);

  if (!open) return null;

  const trimmed = name.trim() || formatNasqoBackupFilename();

  const handleClose = () => {
    keyboard.hide();
    onClose();
  };

  const handleLocalSave = async (advancedProtection = false) => {
    keyboard.hide();
    setSavingCloud(true);
    setSaveError("");
    try {
      const result = await onSaveLocal(trimmed, advancedProtection);
      if (result === "cancelled") return;
      if (result === "saved") triggerHaptic("success");
      onClose();
    } catch (error) {
      triggerHaptic("warning");
      setSaveError(arabicFeedback(error, "تعذر حفظ النسخة المحلية؛ لم يكتمل الحفظ."));
    } finally {
      setSavingCloud(false);
    }
  };

  const handleGoogleSave = async () => {
    keyboard.hide();
    setSavingCloud(true);
    setSaveError("");
    try {
      await onSaveToGoogle(trimmed);
      triggerHaptic("success");
      onClose();
    } catch (error) {
      triggerHaptic("warning");
      setSaveError(arabicFeedback(error, "تعذر حفظ النسخة في Google Drive؛ لم يكتمل الرفع."));
    } finally {
      setSavingCloud(false);
    }
  };

  return (
    <div className="center-modal-layer" data-testid="backup-name-modal">
      <button
        type="button"
        className="center-modal-backdrop"
        disabled={savingCloud}
        onClick={handleClose}
        aria-label="إغلاق اسم النسخة الاحتياطية"
      />
      <section
        className="ref-dialog-card backup-name-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-name-title"
      >
        <h2 id="backup-name-title">اسم النسخة الاحتياطية</h2>

        <label className="ref-outlined-input" htmlFor="backup-name-input">
          <span>اسم النسخة الاحتياطية</span>
          <KeyboardInput
            id="backup-name-input"
            data-testid="backup-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="أدخل اسم النسخة الاحتياطية"
          />
        </label>

        {saveError ? <p role="alert" className="reference-error" data-testid="backup-save-error">{saveError}</p> : null}
        <div className="ref-action-bar cols-3">
          <button
            type="button"
            className="ref-btn blue"
            disabled={savingCloud}
            onClick={() => void handleLocalSave()}
            data-testid="backup-save-local-btn"
          >
            حفظ
          </button>
          {allowAdvancedProtection ? (
            <button
              type="button"
              className="ref-btn purple"
              disabled={savingCloud}
              onClick={() => void handleLocalSave(true)}
              data-testid="backup-save-protection-btn"
            >
              خيارات التشفير
            </button>
          ) : null}
          <button
            type="button"
            className="ref-btn green"
            disabled={savingCloud}
            onClick={() => void handleGoogleSave()}
            data-testid="backup-save-google-btn"
          >
            {savingCloud ? "جارٍ الحفظ..." : "حفظ إلى جوجل"}
          </button>
          <button
            type="button"
            className="ref-btn purple"
            disabled={savingCloud}
            onClick={handleClose}
          >
            إغلاق
          </button>
        </div>
      </section>
    </div>
  );
}
