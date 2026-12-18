import { formatAmount } from "../../accounting";
import { LegacyRecordsPanel } from "../../components/LegacyRecordsPanel";
import { permanentlyDeleteLedger, setLedgerDeleted } from "../../firebase";
import type { LegacyRecord } from "../../utils/legacyRecordDraft";
import { useWorkspace } from "./WorkspaceContext";

export function TrashModal({ open, onClose, onLegacyDraft, onLegacyAccount }: {
  open: boolean; onClose: () => void; onLegacyDraft: (record: LegacyRecord) => void; onLegacyAccount: (id: string) => void;
}) {
  const ctx = useWorkspace();
  if (!open) return null;
  const deletedEntries = ctx.ledger.filter((e) => e.deleted);

  return (
    <div className="center-modal-layer" data-testid="trash-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق سلة المحذوفات" />
      <section className="warehouse-modal legacy-destination-modal" role="dialog" aria-modal="true" aria-labelledby="trash-title">
        <h2 id="trash-title">سلة المحذوفات المحلية ({deletedEntries.length})</h2>
        <LegacyRecordsPanel kind="trash" onDraft={onLegacyDraft} onAccount={onLegacyAccount} />
        {deletedEntries.length === 0 ? (
          <p className="cash-empty">سلة المحذوفات فارغة.</p>
        ) : (
          <div style={{ display: "grid", gap: 8, maxHeight: 280, overflowY: "auto" }}>
            {deletedEntries.map((item) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  border: "1px solid var(--nasqo-line)",
                  borderRadius: 6,
                  fontSize: 12,
                }}
              >
                <div>
                  <strong>
                    #{item.entryNumber} · {item.accountName}
                  </strong>
                  <div style={{ color: "var(--nasqo-muted)" }}>
                    {formatAmount(item.amount)} {item.currency}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    onClick={async () => {
                      try {
                        await setLedgerDeleted(ctx.uid, item.id, false);
                        ctx.showToast("تمت استعادة العملية");
                      }catch(err){ctx.showToast(err instanceof Error?err.message:"تعذرت الاستعادة");}
                    }}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 5,
                      background: "var(--nasqo-home-primary-bg, var(--nasqo-blue, #4338ca))",
                      color: "#fff",
                      fontSize: 11,
                    }}
                  >
                    استعادة
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await permanentlyDeleteLedger(ctx.uid, item.id);
                        ctx.showToast("تم الحذف النهائي");
                      }catch(err){ctx.showToast(err instanceof Error?err.message:"تعذر الحذف");}
                    }}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 5,
                      background: "#c91b08",
                      color: "#fff",
                      fontSize: 11,
                    }}
                  >
                    حذف نهائي
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="form-modal-actions" style={{ gridTemplateColumns: "1fr" }}>
          <button className="cancel" onClick={onClose}>
            إغلاق
          </button>
        </div>
      </section>
    </div>
  );
}
