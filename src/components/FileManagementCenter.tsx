import { useCallback, useEffect, useMemo, useState } from "react";
import {
  attachFileToEntity,
  cancelFileTransfer,
  clearFileDiagnostics,
  confirmInboundFile,
  getFileEngineState,
  isNativeFileEngineAvailable,
  openManagedFileWith,
  pickInboundFiles,
  pickStorageDirectory,
  printManagedFile,
  readManagedFileBytes,
  readManagedFilePreview,
  releaseStorageDirectory,
  removeManagedFile,
  saveManagedFile,
  shareManagedFiles,
  startAuthorizedDownload,
  subscribeFileEngineEvents,
  type FileEngineState,
  type FilePreviewResult,
  type ManagedFileBucket,
  type ManagedFileEntityType,
  type ManagedFileRecord,
} from "../utils/universalFileEngine";
import {
  listSupportedFormats,
  SUPPORTED_FILE_FORMATS,
  type SupportedFileFormatId,
} from "../utils/universalDocumentContract";

export type FileCenterTab = ManagedFileBucket | "transfers" | "storage" | "diagnostics";

export interface FileManagementCenterProps {
  initialBucket?: FileCenterTab;
  workspaceName?: string;
  onOpenImportReview: (kind: "items" | "accounts", bytes: Uint8Array, fileName: string) => void;
  onTriggerBackupRestore: (bytes: Uint8Array, fileName: string, formatId: SupportedFileFormatId) => void;
  onExportWorkspaceBackup?: () => void;
  onNotify: (message: string, durationMs?: number) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileManagementCenter({
  initialBucket = "incoming",
  workspaceName,
  onOpenImportReview,
  onTriggerBackupRestore,
  onExportWorkspaceBackup,
  onNotify,
}: FileManagementCenterProps) {
  const [lang, setLang] = useState<"ar" | "en">("ar");
  const [activeTab, setActiveTab] = useState<FileCenterTab>(initialBucket);
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<string>("all");
  const [entityTypeFilter, setEntityTypeFilter] = useState<string>("all");
  const [state, setState] = useState<FileEngineState>({
    files: [],
    transfers: [],
    destinations: [],
    diagnostics: [],
    storageStats: {},
    pendingIncomingCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<FilePreviewResult | null>(null);
  const [confirmedSensitive, setConfirmedSensitive] = useState(false);

  // Inbound confirmation state
  const [reviewingFileId, setReviewingFileId] = useState<string | null>(null);
  const [inboundDest, setInboundDest] = useState<"items" | "accounts" | "backup" | "attachment">("items");
  const [inboundEntityType, setInboundEntityType] = useState<ManagedFileEntityType>("invoice");
  const [inboundEntityId, setInboundEntityId] = useState("manual-attachment");
  const [inboundConfirmed, setInboundConfirmed] = useState(false);

  // Authorized HTTPS Download state
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadFileName, setDownloadFileName] = useState("");
  const [downloadSha256, setDownloadSha256] = useState("");

  const isAr = lang === "ar";
  const allFormats = useMemo(() => listSupportedFormats(), []);

  const refreshState = useCallback(async () => {
    setLoading(true);
    try {
      const next = await getFileEngineState();
      setState(next);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر تحديث حالة مركز الملفات.");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    setActiveTab(initialBucket);
  }, [initialBucket]);

  useEffect(() => {
    void refreshState();
    const unsub = subscribeFileEngineEvents(() => {
      void refreshState();
    });
    return unsub;
  }, [refreshState]);

  const bucketFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.files.filter((file) => {
      if (
        activeTab === "incoming" ||
        activeTab === "downloads" ||
        activeTab === "exports" ||
        activeTab === "attachments" ||
        activeTab === "backups"
      ) {
        if (file.bucket !== activeTab) return false;
      }
      if (formatFilter !== "all" && file.formatId !== formatFilter) return false;
      if (activeTab === "attachments" && entityTypeFilter !== "all" && file.entityType !== entityTypeFilter) {
        return false;
      }
      if (q && !file.fileName.toLowerCase().includes(q) && !file.sha256.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [state.files, activeTab, formatFilter, entityTypeFilter, query]);

  const activeTransfers = useMemo(
    () => state.transfers.filter((t) => t.status === "running" || t.status === "in_progress"),
    [state.transfers],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleReceiveFiles = async () => {
    setBusyAction("receive");
    try {
      const targetBucket: ManagedFileBucket = activeTab === "attachments" ? "attachments" : "incoming";
      const res = await pickInboundFiles({ multiple: true, bucket: targetBucket });
      if (!res.cancelled) {
        onNotify(isAr ? `تم استلام ${res.files.length} ملفًا للفحص قبل الاعتماد.` : `Received ${res.files.length} file(s) for review.`);
        await refreshState();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر استلام الملف.");
    } finally {
      setBusyAction("");
    }
  };

  const handlePreview = async (fileId: string) => {
    setBusyAction(fileId);
    try {
      const res = await readManagedFilePreview(fileId);
      setPreview(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر معاينة الملف.");
    } finally {
      setBusyAction("");
    }
  };

  const handleShareSelectedOrSingle = async (ids: string[]) => {
    if (!ids.length) return;
    const hasSensitive = ids.some((id) => {
      const f = state.files.find((item) => item.id === id);
      return Boolean(f?.sensitive || f?.formatId === "nasqo_backup");
    });
    if ((hasSensitive || activeTab === "backups") && !confirmedSensitive) {
      onNotify("يرجى تفعيل خانة تأكيد مشاركة الملفات الحساسة أولًا.");
      return;
    }
    setBusyAction("share");
    try {
      await shareManagedFiles(ids, {
        title: workspaceName ? `مستندات ${workspaceName}` : "مستندات نسقو",
        confirmedSensitive: confirmedSensitive || !hasSensitive,
      });
      onNotify(isAr ? "تم فتح نافذة المشاركة الأصلية." : "Opened native Sharesheet.");
      await refreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر مشاركة الملفات.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSaveDestination = async (
    file: ManagedFileRecord,
    dest: "mediastore_downloads" | "saf_save_as" | "saf_tree",
    treeUri?: string,
  ) => {
    if ((file.sensitive || file.formatId === "nasqo_backup") && !confirmedSensitive) {
      onNotify("يرجى تأكيد الموافقة على إخراج النسخ الاحتياطية أو الملفات الحساسة.");
      return;
    }
    setBusyAction(file.id);
    try {
      const res = await saveManagedFile(file.id, dest, { treeUri });
      onNotify(res?.cancelled ? "تم إلغاء الحفظ." : `تم حفظ الملف: ${file.fileName}`);
      await refreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر حفظ الملف.");
    } finally {
      setBusyAction("");
    }
  };

  const handleAuthorizedDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!downloadUrl.trim()) return;
    setBusyAction("download-https");
    try {
      const res = await startAuthorizedDownload(downloadUrl.trim(), {
        fileName: downloadFileName.trim() || undefined,
        expectedSha256: downloadSha256.trim() || undefined,
      });
      if (res?.cancelled) {
        onNotify("تم إلغاء التنزيل.");
      } else {
        onNotify("اكتمل التنزيل والتحقق الأمني بنجاح.");
        setDownloadUrl("");
        setDownloadFileName("");
        setDownloadSha256("");
      }
      await refreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تم حظر التنزيل أو تعذر إتمامه.");
    } finally {
      setBusyAction("");
    }
  };

  const handleConfirmInbound = async (file: ManagedFileRecord) => {
    if (!inboundConfirmed) {
      onNotify("يجب تأكيد مراجعة الملف الوارد قبل تنفيذه أو استيراده.");
      return;
    }
    setBusyAction(file.id);
    try {
      if (inboundDest === "attachment") {
        await confirmInboundFile(file.id, {
          confirmed: true,
          decision: "attached",
          entityType: inboundEntityType,
          entityId: inboundEntityId.trim() || "manual",
        });
        onNotify(`تم إرفاق ${file.fileName} بالسجل المحدد.`);
      } else if (inboundDest === "backup") {
        if (file.formatId !== "nasqo_backup" && file.formatId !== "json") {
          onNotify("الملف المختار ليس بصيغة نسخة احتياطية مدعومة (.back / .sqlite / .json).");
          return;
        }
        const { bytes } = await readManagedFileBytes(file.id);
        await confirmInboundFile(file.id, { confirmed: true, decision: "ready_restore" });
        onTriggerBackupRestore(bytes, file.fileName, file.formatId);
      } else {
        if (file.formatId !== "xlsx" && file.formatId !== "xls" && file.formatId !== "csv" && file.formatId !== "txt") {
          onNotify("الاستيراد الجدولي يدعم فقط XLSX / XLS / CSV / TXT.");
          return;
        }
        const { bytes } = await readManagedFileBytes(file.id);
        await confirmInboundFile(file.id, { confirmed: true, decision: "ready_import" });
        onOpenImportReview(inboundDest === "items" ? "items" : "accounts", bytes, file.fileName);
      }
      setReviewingFileId(null);
      setInboundConfirmed(false);
      await refreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر اعتماد الملف الوارد.");
    } finally {
      setBusyAction("");
    }
  };

  const tabItems: Array<{ id: FileCenterTab; labelAr: string; labelEn: string; count?: number }> = [
    { id: "incoming", labelAr: "الواردة", labelEn: "Incoming", count: state.pendingIncomingCount },
    { id: "downloads", labelAr: "التنزيلات", labelEn: "Downloads" },
    { id: "exports", labelAr: "المصدّرة", labelEn: "Exported" },
    { id: "attachments", labelAr: "المرفقات", labelEn: "Attachments" },
    { id: "backups", labelAr: "النسخ الاحتياطية", labelEn: "Backups" },
    { id: "transfers", labelAr: "سجل النقل", labelEn: "Transfers", count: activeTransfers.length },
    { id: "storage", labelAr: "التخزين والوسائط", labelEn: "Storage" },
    { id: "diagnostics", labelAr: "التشخيص", labelEn: "Diagnostics", count: state.diagnostics.length },
  ];

  const writableSafTrees = state.destinations.filter((d) => d.kind === "saf_tree" && d.writable && d.uri);

  return (
    <main className="nuf-center-page page-with-footer" data-testid="file-management-center" dir={isAr ? "rtl" : "ltr"}>
      <header className="nuf-center-header">
        <div>
          <h1>{isAr ? "مركز الملفات والمشاركة الشامل" : "NASQO Universal File & Share Center"}</h1>
          <p className="nuf-muted">
            {workspaceName ? `${workspaceName} • ` : ""}
            {isAr
              ? "إدارة آمنة غير متصلة بالإنترنت للاستيراد، التصدير، المشاركة، التنزيل، الطباعة والمرفقات"
              : "Offline-first secure intake, sharing, downloads, SAF/MediaStore storage & attachments"}
          </p>
        </div>
        <div className="nuf-header-actions">
          <button
            type="button"
            className="ref-btn"
            data-testid="file-center-lang-toggle"
            onClick={() => setLang((prev) => (prev === "ar" ? "en" : "ar"))}
          >
            {isAr ? "English" : "العربية"}
          </button>
          <button type="button" className="ref-btn blue" data-testid="file-center-receive-btn" onClick={() => void handleReceiveFiles()}>
            {isAr ? "+ استلام / إرفاق ملف" : "+ Receive / Pick File"}
          </button>
        </div>
      </header>

      <section className="nuf-storage-bar" aria-label={isAr ? "سعة التخزين" : "Storage capacity"}>
        <div>
          <strong>{isAr ? "المساحة المتاحة:" : "Available:"}</strong>{" "}
          <span>{formatBytes(state.storageStats.availableBytes)}</span>
          {" • "}
          <strong>{isAr ? "خزنة التطبيق:" : "Vault:"}</strong>{" "}
          <span>{formatBytes(state.storageStats.vaultBytes)}</span>
        </div>
        <div className="nuf-muted">
          {isNativeFileEngineAvailable()
            ? isAr ? "محرك Android الأصلي نشط (Scoped Storage + FileProvider)" : "Android Native File Engine Active"
            : isAr ? "وضع المتصفح / المعاينة المحلية" : "Browser Local Mode"}
        </div>
      </section>

      {activeTransfers.length > 0 ? (
        <section className="nuf-active-transfers" aria-label="عمليات النقل الجارية">
          {activeTransfers.map((tr) => {
            const pct = tr.size_bytes > 0 ? Math.min(100, Math.round((tr.transferred_bytes / tr.size_bytes) * 100)) : 0;
            return (
              <div key={tr.id} className="nuf-transfer-live-row">
                <div>
                  <strong>{tr.file_name}</strong>
                  <div className="nuf-muted">{tr.destination_kind} • {pct}% ({formatBytes(tr.transferred_bytes)} / {formatBytes(tr.size_bytes)})</div>
                </div>
                <button type="button" className="ref-btn purple" onClick={() => void cancelFileTransfer(tr.id).then(refreshState)}>
                  {isAr ? "إلغاء النقل" : "Cancel"}
                </button>
              </div>
            );
          })}
        </section>
      ) : null}

      <div className="nuf-tabs" role="tablist" aria-label={isAr ? "أقسام مركز الملفات" : "File Center Tabs"}>
        {tabItems.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            data-testid={`file-tab-${tab.id}`}
            className={`nuf-tab-btn ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            <span>{isAr ? tab.labelAr : tab.labelEn}</span>
            {tab.count ? <span className="nuf-badge">{tab.count}</span> : null}
          </button>
        ))}
      </div>

      <section className="nuf-toolbar">
        <input
          type="search"
          className="nuf-search-input"
          data-testid="file-center-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isAr ? "ابحث باسم الملف أو البصمة SHA-256..." : "Search filename or SHA-256..."}
          aria-label={isAr ? "بحث في الملفات" : "Search files"}
        />
        <select
          className="nuf-select"
          value={formatFilter}
          onChange={(e) => setFormatFilter(e.target.value)}
          aria-label={isAr ? "تصفية حسب الصيغة" : "Filter by format"}
        >
          <option value="all">{isAr ? "كل الصيغ المدعومة" : "All formats"}</option>
          {allFormats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.id.toUpperCase()} — {isAr ? f.labelAr : f.labelEn}
            </option>
          ))}
        </select>
        {activeTab === "attachments" ? (
          <select
            className="nuf-select"
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            aria-label={isAr ? "نوع السجل المرتبط" : "Filter by entity"}
          >
            <option value="all">{isAr ? "كل السجلات" : "All entities"}</option>
            <option value="invoice">{isAr ? "فواتير" : "Invoices"}</option>
            <option value="voucher">{isAr ? "سندات" : "Vouchers"}</option>
            <option value="account">{isAr ? "حسابات" : "Accounts"}</option>
            <option value="item">{isAr ? "أصناف" : "Items"}</option>
            <option value="report">{isAr ? "تقارير" : "Reports"}</option>
            <option value="backup">{isAr ? "نسخ احتياطية" : "Backups"}</option>
          </select>
        ) : null}
      </section>

      {(activeTab === "exports" || activeTab === "backups") && (
        <div className="nuf-toolbar-secondary">
          <label className="nuf-sensitive-inline">
            <input
              type="checkbox"
              data-testid="file-center-sensitive-confirm"
              checked={confirmedSensitive}
              onChange={(e) => setConfirmedSensitive(e.target.checked)}
            />
            <span>
              {isAr
                ? "تأكيد المستخدم لإخراج أو مشاركة الملفات المالية / النسخ الاحتياطية الحساسة"
                : "Confirm sensitive financial / backup export & sharing"}
            </span>
          </label>
          <div className="nuf-inline-row">
            {selectedIds.length > 0 ? (
              <button
                type="button"
                className="ref-btn blue"
                data-testid="file-center-multi-share"
                onClick={() => void handleShareSelectedOrSingle(selectedIds)}
              >
                {isAr ? `مشاركة المحدد (${selectedIds.length})` : `Share Selected (${selectedIds.length})`}
              </button>
            ) : null}
            {activeTab === "backups" && onExportWorkspaceBackup ? (
              <button type="button" className="ref-btn green" onClick={onExportWorkspaceBackup}>
                {isAr ? "إنشاء نسخة احتياطية جديدة" : "Create Backup"}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {activeTab === "downloads" ? (
        <form className="nuf-download-form" onSubmit={(e) => void handleAuthorizedDownload(e)}>
          <div className="nuf-label">{isAr ? "تنزيل عن بُعد مصرّح به (HTTPS فقط + حماية SSRF)" : "Authorized HTTPS Download"}</div>
          <div className="nuf-download-grid">
            <input
              type="url"
              className="nuf-search-input"
              placeholder="https://example.com/report.pdf"
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
              required
            />
            <input
              type="text"
              className="nuf-search-input"
              placeholder={isAr ? "اسم اختياري للملف" : "Optional filename"}
              value={downloadFileName}
              onChange={(e) => setDownloadFileName(e.target.value)}
            />
            <input
              type="text"
              className="nuf-search-input"
              placeholder={isAr ? "SHA-256 للتحقق (اختياري)" : "Expected SHA-256 (optional)"}
              value={downloadSha256}
              onChange={(e) => setDownloadSha256(e.target.value)}
            />
            <button type="submit" className="ref-btn blue" disabled={busyAction === "download-https"}>
              {isAr ? "بدء التنزيل الآمن" : "Start Download"}
            </button>
          </div>
        </form>
      ) : null}

      {activeTab === "transfers" ? (
        <section className="nuf-card-list" data-testid="file-transfers-list">
          {state.transfers.length === 0 ? (
            <p className="nuf-empty">{isAr ? "لا توجد عمليات نقل مسجلة بعد." : "No transfer records yet."}</p>
          ) : (
            state.transfers.map((tr) => (
              <article key={tr.id} className="nuf-item-card">
                <div className="nuf-item-main">
                  <strong>{tr.file_name}</strong>
                  <div className="nuf-muted">
                    {tr.direction} • {tr.destination_kind} • {formatBytes(tr.size_bytes)} • {new Date(tr.created_at).toLocaleString()}
                  </div>
                  {tr.error_message ? <div className="nuf-error-text">{tr.error_message}</div> : null}
                </div>
                <span className={`nuf-status-pill ${tr.status}`}>{tr.status}</span>
              </article>
            ))
          )}
        </section>
      ) : activeTab === "storage" ? (
        <section className="nuf-card-list" data-testid="file-storage-list">
          <div className="nuf-inline-row">
            <button
              type="button"
              className="ref-btn blue"
              onClick={() => void pickStorageDirectory().then(refreshState).catch((e) => onNotify(String(e)))}
            >
              {isAr ? "+ إضافة مجلد SAF / USB / بطاقة SD" : "+ Add SAF / USB / SD Directory"}
            </button>
          </div>
          {state.destinations.map((dest) => (
            <article key={dest.id} className="nuf-item-card">
              <div className="nuf-item-main">
                <strong>{isAr ? dest.labelAr : dest.labelEn}</strong>
                <div className="nuf-muted">
                  {dest.kind} {dest.uri ? `• ${dest.uri.slice(0, 64)}` : ""}
                </div>
                {dest.revoked ? (
                  <div className="nuf-error-text">
                    {isAr ? "أُلغيت صلاحية الوصول لهذا المجلد من النظام؛ أعد اختياره للمتابعة." : "Permission revoked; re-select directory."}
                  </div>
                ) : null}
              </div>
              {dest.kind === "saf_tree" && dest.uri ? (
                <button
                  type="button"
                  className="ref-btn purple"
                  onClick={() => void releaseStorageDirectory(dest.uri!).then(refreshState)}
                >
                  {isAr ? "إلغاء الربط" : "Release"}
                </button>
              ) : (
                <span className={`nuf-status-pill ${dest.available ? "completed" : "failed"}`}>
                  {dest.available ? (isAr ? "متاح" : "Available") : isAr ? "غير متصل" : "Unavailable"}
                </span>
              )}
            </article>
          ))}
        </section>
      ) : activeTab === "diagnostics" ? (
        <section className="nuf-card-list" data-testid="file-diagnostics-list">
          <div className="nuf-inline-row">
            <button type="button" className="ref-btn purple" onClick={() => void clearFileDiagnostics().then(refreshState)}>
              {isAr ? "مسح سجل التشخيص" : "Clear Diagnostics"}
            </button>
          </div>
          {state.diagnostics.length === 0 ? (
            <p className="nuf-empty">{isAr ? "لا توجد أخطاء أو ملفات مرفوضة في السجل." : "No rejected files or diagnostics."}</p>
          ) : (
            state.diagnostics.map((d) => (
              <article key={d.id} className="nuf-item-card">
                <div className="nuf-item-main">
                  <strong>{d.file_name} ({d.category})</strong>
                  <div className="nuf-error-text">{d.message}</div>
                  <div className="nuf-muted">{new Date(d.created_at).toLocaleString()}</div>
                </div>
                <span className="nuf-status-pill failed">{d.severity}</span>
              </article>
            ))
          )}
          <div className="nuf-matrix-box">
            <strong>{isAr ? "مصفوفة الصيغ المدعومة (12 صيغة):" : "Supported Formats Matrix:"}</strong>
            <div className="nuf-matrix-grid">
              {allFormats.map((f) => (
                <div key={f.id} className="nuf-matrix-cell">
                  <strong>{f.id.toUpperCase()}</strong>
                  <span>{isAr ? f.labelAr : f.labelEn}</span>
                  <small>
                    {f.capabilities.import ? "Import " : ""}
                    {f.capabilities.restore ? "Restore " : ""}
                    {f.capabilities.print ? "Print " : ""}
                    {f.capabilities.share ? "Share " : ""}
                    {f.capabilities.attach ? "Attach" : ""}
                  </small>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : (
        <section className="nuf-card-list" data-testid="file-center-list">
          {loading ? <p className="nuf-muted">{isAr ? "جارٍ التحميل..." : "Loading..."}</p> : null}
          {!loading && bucketFiles.length === 0 ? (
            <p className="nuf-empty">{isAr ? "لا توجد ملفات في هذا القسم حاليًا." : "No files in this section yet."}</p>
          ) : null}
          {bucketFiles.map((file) => {
            const spec = SUPPORTED_FILE_FORMATS[file.formatId];
            const isSelected = selectedIds.includes(file.id);
            const isReviewOpen = reviewingFileId === file.id;
            return (
              <article key={file.id} className="nuf-item-card" data-testid={`managed-file-card-${file.id}`}>
                <div className="nuf-item-top">
                  {(activeTab === "exports" || activeTab === "attachments") ? (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(file.id)}
                      aria-label={`تحديد ${file.fileName}`}
                    />
                  ) : null}
                  <div className="nuf-item-main">
                    <div className="nuf-title-row">
                      <strong>{file.fileName}</strong>
                      <span className="nuf-format-tag">{file.formatId.toUpperCase()}</span>
                      {file.duplicateOfId ? (
                        <span className="nuf-dup-tag" data-testid="duplicate-sha256-badge">
                          {isAr ? "ملف مكرر (SHA-256)" : "Duplicate SHA-256"}
                        </span>
                      ) : null}
                      {file.bucket === "incoming" && file.status === "pending_review" ? (
                        <span className="nuf-untrusted-tag">{isAr ? "غير موثوق حتى التأكيد" : "Untrusted"}</span>
                      ) : null}
                    </div>
                    <div className="nuf-muted">
                      {formatBytes(file.sizeBytes)} • SHA-256: <bdi>{file.sha256.slice(0, 14)}…</bdi> • {file.sourceOrigin}
                      {file.entityType && file.entityId ? ` • مرتبط بـ ${file.entityType} #${file.entityId}` : ""}
                    </div>
                  </div>
                </div>

                <div className="nuf-item-actions">
                  {spec?.capabilities.preview ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void handlePreview(file.id)}>
                      {isAr ? "معاينة" : "Preview"}
                    </button>
                  ) : null}
                  {spec?.capabilities.share ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void handleShareSelectedOrSingle([file.id])}>
                      {isAr ? "مشاركة" : "Share"}
                    </button>
                  ) : null}
                  {spec?.capabilities.download ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void handleSaveDestination(file, "mediastore_downloads")}>
                      {isAr ? "تنزيل" : "Download"}
                    </button>
                  ) : null}
                  {spec?.capabilities.saveAs ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void handleSaveDestination(file, "saf_save_as")}>
                      {isAr ? "حفظ باسم" : "Save As"}
                    </button>
                  ) : null}
                  {writableSafTrees.length > 0 && spec?.capabilities.saveAs ? (
                    <button
                      type="button"
                      className="nuf-mini-btn"
                      onClick={() => void handleSaveDestination(file, "saf_tree", writableSafTrees[0].uri || undefined)}
                    >
                      {isAr ? "حفظ في USB/مجلد" : "Save to SAF Folder"}
                    </button>
                  ) : null}
                  {spec?.capabilities.openWith ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void openManagedFileWith(file.id).catch((e) => onNotify(String(e)))}>
                      {isAr ? "فتح باستخدام" : "Open With"}
                    </button>
                  ) : null}
                  {spec?.capabilities.print ? (
                    <button type="button" className="nuf-mini-btn" onClick={() => void printManagedFile(file.id, { title: file.fileName }).catch((e) => onNotify(String(e)))}>
                      {isAr ? "طباعة" : "Print"}
                    </button>
                  ) : null}
                  {activeTab === "incoming" ? (
                    <button
                      type="button"
                      className="nuf-mini-btn accent"
                      data-testid={`review-inbound-${file.id}`}
                      onClick={() => {
                        setReviewingFileId(isReviewOpen ? null : file.id);
                        setInboundConfirmed(false);
                        setInboundDest(file.formatId === "nasqo_backup" ? "backup" : spec?.capabilities.import ? "items" : "attachment");
                      }}
                    >
                      {isAr ? "اعتماد / توجيه" : "Review & Route"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="nuf-mini-btn danger"
                    onClick={() => void removeManagedFile(file.id).then(refreshState)}
                  >
                    {isAr ? "حذف" : "Remove"}
                  </button>
                </div>

                {isReviewOpen ? (
                  <div className="nuf-inbound-review-panel" data-testid="inbound-review-panel">
                    <div className="nuf-inline-row">
                      <select
                        className="nuf-select"
                        value={inboundDest}
                        onChange={(e) => setInboundDest(e.target.value as typeof inboundDest)}
                        aria-label="وجهة الاستيراد"
                      >
                        <option value="items">{isAr ? "استيراد أصناف للمراجعة (DataImportReview)" : "Items Import Review"}</option>
                        <option value="accounts">{isAr ? "استيراد حسابات للمراجعة (DataImportReview)" : "Accounts Import Review"}</option>
                        <option value="backup">{isAr ? "فحص واستعادة نسخة احتياطية" : "Backup Restore"}</option>
                        <option value="attachment">{isAr ? "تثبيت كمرفق بسجل" : "Attach to Record"}</option>
                      </select>
                      {inboundDest === "attachment" ? (
                        <>
                          <select
                            className="nuf-select"
                            value={inboundEntityType}
                            onChange={(e) => setInboundEntityType(e.target.value as ManagedFileEntityType)}
                          >
                            <option value="invoice">فاتورة</option>
                            <option value="voucher">سند</option>
                            <option value="account">حساب</option>
                            <option value="item">صنف</option>
                          </select>
                          <input
                            type="text"
                            className="nuf-search-input"
                            value={inboundEntityId}
                            onChange={(e) => setInboundEntityId(e.target.value)}
                            placeholder="معرف السجل"
                          />
                        </>
                      ) : null}
                    </div>
                    <label className="nuf-sensitive-inline">
                      <input
                        type="checkbox"
                        data-testid="inbound-confirm-checkbox"
                        checked={inboundConfirmed}
                        onChange={(e) => setInboundConfirmed(e.target.checked)}
                      />
                      <span>
                        {isAr
                          ? "أؤكد أنني راجعت مصدر هذا الملف الوارد وأوافق صراحة على توجيهه دون ترحيل محاسبي تلقائي"
                          : "I explicitly confirm reviewing this untrusted incoming file"}
                      </span>
                    </label>
                    <button
                      type="button"
                      className="ref-btn green"
                      data-testid="inbound-confirm-submit"
                      onClick={() => void handleConfirmInbound(file)}
                    >
                      {isAr ? "تنفيذ التوجيه المعتمد" : "Proceed"}
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      )}

      {preview ? (
        <section className="nuf-preview-box" data-testid="file-center-preview">
          <div className="nuf-preview-meta">
            <strong>{preview.file.fileName}</strong>
            <button type="button" className="nuf-mini-btn" onClick={() => setPreview(null)}>
              {isAr ? "إغلاق المعاينة" : "Close"}
            </button>
          </div>
          {preview.previewKind === "image" && preview.textPreview ? (
            <img src={preview.textPreview} alt={preview.file.fileName} className="nuf-preview-img" />
          ) : preview.textPreview ? (
            <pre className="nuf-preview-pre">{preview.textPreview.slice(0, 4000)}</pre>
          ) : preview.zipEntries.length > 0 ? (
            <pre className="nuf-preview-pre">{preview.zipEntries.join("\n")}</pre>
          ) : (
            <p className="nuf-muted">{isAr ? "تم فحص الملف وبصمته الرقمية بنجاح." : "Integrity verified."}</p>
          )}
        </section>
      ) : null}
    </main>
  );
}
