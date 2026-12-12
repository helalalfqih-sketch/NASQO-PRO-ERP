import { useUnsavedForm } from "../hybrid/useUnsavedForm";

export function UnsavedFormPrompt({ guard }: { guard: ReturnType<typeof useUnsavedForm> }) {
  if (!guard.promptOpen) return null;
  return <div className="center-modal-layer" style={{ zIndex: 1000 }} data-testid="unsaved-form-dialog">
    <button className="center-modal-backdrop" aria-label="إغلاق تنبيه التعديلات" onClick={guard.continueEditing} />
    <section className="transaction-modal" style={{ zIndex: 1 }} role="alertdialog" aria-modal="true" aria-label="تعديلات غير محفوظة">
      <h2>تعديلات غير محفوظة</h2>
      <p>حفظ المسودة محلي فقط ولا يرحّل قيدًا أو حركة مخزون.</p>
      {guard.error ? <p role="alert">{guard.error}</p> : null}
      <div className="form-modal-actions">
        <button onClick={guard.continueEditing}>متابعة التحرير</button>
        <button onClick={guard.discard}>تجاهل التعديلات</button>
        <button onClick={guard.saveAndClose}>حفظ مسودة دون ترحيل</button>
      </div>
    </section>
  </div>;
}
