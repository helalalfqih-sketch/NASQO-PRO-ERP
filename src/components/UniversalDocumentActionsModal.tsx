import { useEffect, useState } from "react";
import {
  attachFileToEntity,
  getFileEngineState,
  isNativeFileEngineAvailable,
  listEntityAttachments,
  openManagedFileWith,
  pickInboundFiles,
  pickStorageDirectory,
  readManagedFileBytes,
  readManagedFilePreview,
  saveManagedFile,
  shareManagedFiles,
  universalPrintDocument,
  uploadManagedFile,
  type FilePreviewResult,
  type ManagedFileBucket,
  type ManagedFileEntityType,
  type ManagedFileRecord,
  type StorageDestinationRecord,
  type UploadPostAction,
} from "../utils/universalFileEngine";
import {
  formatSupportsCapability,
  requiresSensitiveExportConfirmation,
  SUPPORTED_FILE_FORMATS,
  type SupportedFileFormatId,
  type UniversalDocumentSourceKind,
} from "../utils/universalDocumentContract";

export interface BuiltDocumentPayload {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
}

export interface UniversalDocumentActionsModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  sourceKind: UniversalDocumentSourceKind;
  entityType?: ManagedFileEntityType;
  entityId?: string;
  defaultFormatId?: SupportedFileFormatId;
  availableFormats?: SupportedFileFormatId[];
  onBuildBytes: (formatId: SupportedFileFormatId) => Promise<BuiltDocumentPayload>;
  onOpenFileCenter?: (bucket?: ManagedFileBucket) => void;
  onImportSelectedFile?: (file: ManagedFileRecord, bytes: Uint8Array) => void;
  onStatus?: (message: string, level?: "info" | "success" | "warning" | "error") => void;
  allowImport?: boolean;
}

export function UniversalDocumentActionsModal({
  open,
  onClose,
  title,
  sourceKind,
  entityType,
  entityId,
  defaultFormatId = "pdf",
  availableFormats = ["pdf", "xlsx", "csv", "txt", "json"],
  onBuildBytes,
  onOpenFileCenter,
  onImportSelectedFile,
  onStatus,
  allowImport = false,
}: UniversalDocumentActionsModalProps) {
  const [selectedFormat, setSelectedFormat] = useState<SupportedFileFormatId>(defaultFormatId);
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [errorText, setErrorText] = useState("");
  const [confirmedSensitive, setConfirmedSensitive] = useState(false);
  const [attachments, setAttachments] = useState<ManagedFileRecord[]>([]);
  const [destinations, setDestinations] = useState<StorageDestinationRecord[]>([]);
  const [selectedTreeUri, setSelectedTreeUri] = useState("");
  const [preview, setPreview] = useState<FilePreviewResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedFormat(defaultFormatId);
    setConfirmedSensitive(false);
    setErrorText("");
    setProgressText("");
    setPreview(null);
    let active = true;
    void Promise.all([
      entityType && entityId ? listEntityAttachments(entityType, entityId) : Promise.resolve([]),
      getFileEngineState(),
    ])
      .then(([att, state]) => {
        if (!active) return;
        setAttachments(att);
        setDestinations(state.destinations || []);
        const writableTree = (state.destinations || []).find((d) => d.kind === "saf_tree" && d.writable && d.uri);
        if (writableTree?.uri) setSelectedTreeUri(writableTree.uri);
      })
      .catch(() => {
        // Keep modal usable even if listing fails
      });
    return () => {
      active = false;
    };
  }, [open, defaultFormatId, entityType, entityId]);

  if (!open) return null;

  const formatSpec = SUPPORTED_FILE_FORMATS[selectedFormat];
  const needsSensitiveConfirm = requiresSensitiveExportConfirmation({
    sourceKind,
    formatId: selectedFormat,
  });

  const notify = (msg: string, level: "info" | "success" | "warning" | "error" = "info") => {
    onStatus?.(msg, level);
  };

  const runWithGeneratedDocument = async (
    postAction?: UploadPostAction,
    targetBucket: ManagedFileBucket = sourceKind === "backup" ? "backups" : "exports",
  ) => {
    setErrorText("");
    if (
      needsSensitiveConfirm &&
      !confirmedSensitive &&
      (postAction === "share" || postAction === "save_downloads" || postAction === "save_as" || postAction === "saf_tree" || postAction === "open_with")
    ) {
      setErrorText("يرجى تأكيد الموافقة على تصدير أو مشاركة البيانات الحساسة قبل المتابعة.");
      return;
    }
    setBusy(true);
    setProgressText("جارٍ تجهيز المستند والتحقق من صيغته...");
    try {
      const built = await onBuildBytes(selectedFormat);
      if (postAction === "print") {
        await universalPrintDocument({
          title,
          sourceKind,
          formatId: selectedFormat,
          fileName: built.fileName,
          bytes: built.bytes,
        });
        notify("تم إرسال المستند إلى محرك الطباعة العالمي NASQO Print Engine 360.", "success");
        return;
      }

      const uploaded = await uploadManagedFile(built.bytes, {
        bucket: targetBucket,
        fileName: built.fileName,
        mimeType: built.mimeType,
        sourceOrigin: `doc_action_${sourceKind}`,
        entityType,
        entityId,
        sensitive: needsSensitiveConfirm,
        postAction,
        treeUri: postAction === "saf_tree" ? selectedTreeUri : undefined,
        title,
        text: title,
        confirmedSensitive,
        onProgress: (sent, total) => {
          const pct = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 100;
          setProgressText(`جارٍ النقل الآمن... ${pct}%`);
        },
      });

      if (!postAction) {
        const prev = await readManagedFilePreview(uploaded.file.id);
        setPreview(prev);
        notify(`تم حفظ المستند في مركز الملفات: ${uploaded.file.fileName}`, "success");
      } else if (postAction === "share") {
        notify("تم فتح قائمة المشاركة الأصلية (Sharesheet).", "success");
      } else if (postAction === "open_with") {
        notify("تم تمرير المستند بأذونات مؤقتة للتطبيق الخارجي.", "success");
      } else {
        const cancelled = Boolean(uploaded.actionResult?.cancelled);
        notify(cancelled ? "أُلغي حفظ الملف من قِبل المستخدم." : `اكتمل حفظ الملف: ${uploaded.file.fileName}`, cancelled ? "info" : "success");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر تنفيذ إجراء المستند.";
      setErrorText(msg);
      notify(msg, "error");
    } finally {
      setBusy(false);
      setProgressText("");
    }
  };

  const handleAttachFromDevice = async () => {
    if (!entityType || !entityId) {
      setErrorText("هذا المستند غير مرتبط بمعرف سجل محفوظ للإرفاق بعد.");
      return;
    }
    setBusy(true);
    setErrorText("");
    try {
      const picked = await pickInboundFiles({ multiple: true, bucket: "attachments" });
      if (picked.cancelled || !picked.files.length) return;
      for (const f of picked.files) {
        await attachFileToEntity(f.id, entityType, entityId);
      }
      const updated = await listEntityAttachments(entityType, entityId);
      setAttachments(updated);
      notify(`تم إرفاق ${picked.files.length} ملف بالسجل بنجاح.`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر إرفاق الملف.";
      setErrorText(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveInbound = async () => {
    setBusy(true);
    setErrorText("");
    try {
      const picked = await pickInboundFiles({ multiple: true, bucket: "incoming" });
      if (picked.cancelled) return;
      notify(`تم استلام ${picked.files.length} ملفًا إلى صندوق الملفات الواردة قيد المراجعة.`, "success");
      onOpenFileCenter?.("incoming");
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر استقبال الملف الوارد.";
      setErrorText(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDirectImport = async () => {
    setBusy(true);
    setErrorText("");
    try {
      const picked = await pickInboundFiles({ multiple: false, bucket: "incoming" });
      if (picked.cancelled || !picked.files.length) return;
      const chosen = picked.files[0];
      if (!formatSupportsCapability(chosen.formatId, "import") && !formatSupportsCapability(chosen.formatId, "restore")) {
        setErrorText(`صيغة الملف ${chosen.fileName} مخصصة للمعاينة أو الإرفاق فقط ولا تدعم الاستيراد.`);
        return;
      }
      if (onImportSelectedFile) {
        const { bytes } = await readManagedFileBytes(chosen.id);
        onClose();
        onImportSelectedFile(chosen, bytes);
      } else {
        onOpenFileCenter?.("incoming");
        onClose();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر فتح ملف الاستيراد.";
      setErrorText(msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePickExternalFolder = async () => {
    setErrorText("");
    try {
      const res = await pickStorageDirectory();
      if (!res?.cancelled) {
        const state = await getFileEngineState();
        setDestinations(state.destinations || []);
        const dest = res.destination as { uri?: string } | undefined;
        if (dest?.uri) setSelectedTreeUri(dest.uri);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "تعذر اختيار المجلد الخارجي.");
    }
  };

  return (
    <div className="center-modal-layer" data-testid="universal-document-actions-modal">
      <button className="center-modal-backdrop" aria-label="إغلاق إجراءات المستند" onClick={onClose} />
      <section className="ref-dialog-card nuf-modal-card" role="dialog" aria-modal="true" aria-labelledby="nuf-doc-title">
        <div className="nuf-modal-head">
          <div>
            <h2 id="nuf-doc-title">{title}</h2>
            <p className="nuf-muted">بوابة المستندات والملفات الشاملة • دون أي تعديل على القيود المحاسبية</p>
          </div>
          <button type="button" className="nuf-close-btn" onClick={onClose} aria-label="إغلاق">×</button>
        </div>

        <div className="nuf-section">
          <div className="nuf-label">صيغة الإخراج:</div>
          <div className="nuf-pill-row" role="radiogroup" aria-label="صيغة الملف">
            {availableFormats.map((fid) => {
              const spec = SUPPORTED_FILE_FORMATS[fid];
              if (!spec) return null;
              const active = selectedFormat === fid;
              return (
                <button
                  key={fid}
                  type="button"
                  className={`nuf-format-pill ${active ? "active" : ""}`}
                  onClick={() => setSelectedFormat(fid)}
                  disabled={busy}
                >
                  {fid.toUpperCase()} — {spec.labelAr}
                </button>
              );
            })}
          </div>
        </div>

        {needsSensitiveConfirm ? (
          <label className="nuf-sensitive-box">
            <input
              type="checkbox"
              checked={confirmedSensitive}
              onChange={(e) => setConfirmedSensitive(e.target.checked)}
            />
            <span>أؤكد موافقتي على تصدير أو مشاركة هذا المستند المالي الحساس خارج مساحة العمل</span>
          </label>
        ) : null}

        {isNativeFileEngineAvailable() ? (
          <div className="nuf-section nuf-inline-row">
            <select
              className="nuf-select"
              value={selectedTreeUri}
              onChange={(e) => setSelectedTreeUri(e.target.value)}
              aria-label="وجهة التخزين الخارجي"
            >
              <option value="">التنزيلات الافتراضية أو اختيار عند الحفظ</option>
              {destinations
                .filter((d) => d.kind === "saf_tree" && d.uri)
                .map((d) => (
                  <option key={d.id} value={d.uri || ""}>
                    {d.labelAr} {d.revoked ? "(صلاحية ملغاة)" : ""}
                  </option>
                ))}
            </select>
            <button type="button" className="ref-btn" onClick={() => void handlePickExternalFolder()} disabled={busy}>
              مجلد خارجي / USB
            </button>
          </div>
        ) : null}

        {progressText ? <div className="nuf-info-banner">{progressText}</div> : null}
        {errorText ? <div className="nuf-error-banner" role="alert">{errorText}</div> : null}

        <div className="nuf-actions-grid">
          <button
            type="button"
            className="ref-btn blue"
            disabled={busy || !formatSpec?.capabilities.preview}
            onClick={() => void runWithGeneratedDocument(undefined, "exports")}
          >
            معاينة
          </button>
          <button
            type="button"
            className="ref-btn blue"
            disabled={busy || !formatSpec?.capabilities.share}
            onClick={() => void runWithGeneratedDocument("share")}
          >
            مشاركة
          </button>
          <button
            type="button"
            className="ref-btn blue"
            disabled={busy || !formatSpec?.capabilities.download}
            onClick={() => void runWithGeneratedDocument("save_downloads")}
          >
            تنزيل (Downloads)
          </button>
          <button
            type="button"
            className="ref-btn"
            disabled={busy || !formatSpec?.capabilities.saveAs}
            onClick={() => void runWithGeneratedDocument(selectedTreeUri ? "saf_tree" : "save_as")}
          >
            حفظ باسم (SAF)
          </button>
          <button
            type="button"
            className="ref-btn"
            disabled={busy || !formatSpec?.capabilities.openWith}
            onClick={() => void runWithGeneratedDocument("open_with")}
          >
            فتح باستخدام
          </button>
          <button
            type="button"
            className="ref-btn green"
            disabled={busy || !formatSpec?.capabilities.print}
            onClick={() => void runWithGeneratedDocument("print")}
          >
            طباعة (Print 360)
          </button>
          <button
            type="button"
            className="ref-btn"
            disabled={busy || !formatSpec?.capabilities.export}
            onClick={() => void runWithGeneratedDocument(undefined, sourceKind === "backup" ? "backups" : "exports")}
          >
            تصدير للمركز
          </button>
          <button
            type="button"
            className="ref-btn"
            disabled={busy || !entityType || !entityId}
            onClick={() => void handleAttachFromDevice()}
          >
            إرفاق ملف
          </button>
          <button
            type="button"
            className="ref-btn"
            disabled={busy}
            onClick={() => void handleReceiveInbound()}
          >
            استلام ملف
          </button>
          {allowImport ? (
            <button
              type="button"
              className="ref-btn orange"
              disabled={busy}
              onClick={() => void handleDirectImport()}
            >
              استيراد ملف
            </button>
          ) : null}
        </div>

        {preview ? (
          <div className="nuf-preview-box">
            <div className="nuf-preview-meta">
              <strong>{preview.file.fileName}</strong>
              <span>{(preview.file.sizeBytes / 1024).toFixed(1)} KB • SHA-256: {preview.file.sha256.slice(0, 12)}…</span>
            </div>
            {preview.previewKind === "image" && preview.textPreview ? (
              <img src={preview.textPreview} alt={preview.file.fileName} className="nuf-preview-img" />
            ) : preview.textPreview ? (
              <pre className="nuf-preview-pre">{preview.textPreview.slice(0, 2000)}</pre>
            ) : preview.zipEntries.length > 0 ? (
              <pre className="nuf-preview-pre">{preview.zipEntries.join("\n")}</pre>
            ) : (
              <p className="nuf-muted">تم التحقق من سلامة الملف وتخزينه بالخزنة الآمنة.</p>
            )}
          </div>
        ) : null}

        {entityType && entityId ? (
          <div className="nuf-section">
            <div className="nuf-label">مرفقات هذا السجل ({attachments.length}):</div>
            {attachments.length === 0 ? (
              <p className="nuf-muted">لا توجد مرفقات مرتبطة بهذا السجل حاليًا.</p>
            ) : (
              <div className="nuf-att-list">
                {attachments.map((att) => (
                  <div key={att.id} className="nuf-att-row">
                    <div>
                      <strong>{att.fileName}</strong>
                      <div className="nuf-muted">{att.formatId.toUpperCase()} • {(att.sizeBytes / 1024).toFixed(1)} KB</div>
                    </div>
                    <div className="nuf-att-btns">
                      <button
                        type="button"
                        className="nuf-mini-btn"
                        onClick={() => void readManagedFilePreview(att.id).then(setPreview).catch((e) => setErrorText(String(e)))}
                      >
                        معاينة
                      </button>
                      <button
                        type="button"
                        className="nuf-mini-btn"
                        onClick={() => void shareManagedFiles([att.id], { title: att.fileName, confirmedSensitive: true }).catch((e) => setErrorText(String(e)))}
                      >
                        مشاركة
                      </button>
                      <button
                        type="button"
                        className="nuf-mini-btn"
                        onClick={() => void saveManagedFile(att.id, "mediastore_downloads").catch((e) => setErrorText(String(e)))}
                      >
                        تنزيل
                      </button>
                      <button
                        type="button"
                        className="nuf-mini-btn"
                        onClick={() => void openManagedFileWith(att.id).catch((e) => setErrorText(String(e)))}
                      >
                        فتح
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <div className="nuf-modal-foot">
          {onOpenFileCenter ? (
            <button
              type="button"
              className="ref-btn"
              onClick={() => {
                onClose();
                onOpenFileCenter("exports");
              }}
            >
              فتح مركز الملفات والمشاركة
            </button>
          ) : null}
          <button type="button" className="ref-btn purple" onClick={onClose}>
            إغلاق
          </button>
        </div>
      </section>
    </div>
  );
}
