import { useEffect, useRef } from "react";
import { amountToArabicWords, formatAmount } from "../../accounting";
import type { LedgerEntryRecord } from "../../types";
import type { UnifiedInvoiceLine } from "../../firebase";
import { formatQuantity } from "../../utils/quantityFormat";

export function CashInvoiceDocument({
  companyName,
  entry,
  generatedAt,
  scale,
  footerNote,
  invoiceLines = [],
  onHeightChange,
}: {
  companyName: string;
  entry: LedgerEntryRecord;
  generatedAt: Date;
  scale: number;
  footerNote?: string;
  invoiceLines?: readonly UnifiedInvoiceLine[];
  onHeightChange?: (height: number) => void;
}) {
  const documentRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const document = documentRef.current;
    if (!document || !onHeightChange) return;
    const measure = () => onHeightChange(document.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document);
    return () => observer.disconnect();
  }, [onHeightChange]);
  const stamp = `${generatedAt.getFullYear()}-${String(generatedAt.getMonth() + 1).padStart(2, "0")}-${String(
    generatedAt.getDate(),
  ).padStart(2, "0")} ${String(generatedAt.getHours()).padStart(2, "0")}:${String(
    generatedAt.getMinutes(),
  ).padStart(2, "0")}`;

  const lines = entry.details
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const totalQuantity =
    invoiceLines.length > 0
      ? invoiceLines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)
      : Math.max(1, lines.length);

  const tafqeetText = amountToArabicWords(entry.amount, entry.currency);

  return (
    <article
      ref={documentRef}
      className="cash-invoice-document cash-invoice-document-flow"
      data-testid="cash-invoice-document"
      dir="rtl"
      aria-label={`مستند رقم ${entry.entryNumber}`}
      style={{
        transform: `scale(${scale})`,
        minHeight: Math.max(908, 600 + Math.max(invoiceLines.length, lines.length, 1) * 52),
      }}
    >
      <div className="cash-invoice-header-band">
        <div className="cash-invoice-merchant arabic">
          <span>{companyName}</span>
          <span>إدارة الحسابات والفواتير</span>
        </div>
        <div className="cash-invoice-center-badge">
          <h1>{entry.typeLabel}</h1>
        </div>
        <div className="cash-invoice-merchant english" lang="en" dir="ltr">
          <span>NASQO PRO</span>
          <span>Business Accounting</span>
        </div>
      </div>
      <div className="cash-invoice-divider-flow" />
      <div className="cash-invoice-meta-pair">
        <p className="cash-invoice-date-flow">
          التاريخ : <bdi>{entry.entryDate}</bdi>
        </p>
        <p className="cash-invoice-number-flow">
          الرقم : <bdi>{entry.entryNumber}</bdi>
        </p>
      </div>
      <div className="cash-invoice-meta-pair">
        <p className="cash-invoice-recipient-flow">الأخ / {entry.accountName}</p>
        <p className="cash-invoice-salutation-flow">المحترم</p>
      </div>
      {entry.sourceReference ? (
        <p className="cash-invoice-description-flow" data-testid="cash-invoice-source-reference" style={{ overflowWrap: "anywhere" }}>
          المرجع / {entry.sourceReference}
        </p>
      ) : null}
      <p className="cash-invoice-description-flow" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        البيان /{entry.warehouseName ? ` (${entry.warehouseName})` : ""}
        {entry.details && entry.details !== entry.typeLabel
          ? ` ${entry.details}`
          : ""}
      </p>
      <table className="cash-invoice-table cash-invoice-table-flow" aria-label="بنود المستند">
        <colgroup>
          <col style={{ width: 538 }} />
          <col style={{ width: 146 }} />
          <col style={{ width: 172 }} />
          <col style={{ width: 134 }} />
          <col style={{ width: 194 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">الصنف</th>
            <th scope="col">الوحدة</th>
            <th scope="col">سعر الوحدة</th>
            <th scope="col">الكمية</th>
            <th scope="col">المجموع</th>
          </tr>
        </thead>
        <tbody>
          {invoiceLines.length > 0 ? (
            invoiceLines.map((line) => (
              <tr key={line.id}>
                <td>
                  {line.itemName || line.details || entry.typeLabel}
                  <div data-testid={`cash-invoice-line-metadata-${line.id}`} style={{ fontSize: "0.75em", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {line.details && line.details !== line.itemName ? <div>البيان: {line.details}</div> : null}
                    {line.discount != null && line.discount !== 0 ? <div>خصم البند المسجل: {formatAmount(line.discount)}</div> : null}
                    {line.bonus != null && line.bonus !== 0 ? <div>الكمية المجانية: {formatAmount(line.bonus)}</div> : null}
                    {line.expiryDate ? <div>تاريخ الصلاحية: {line.expiryDate}</div> : null}
                  </div>
                </td>
                <td>{line.unit || "حبة"}</td>
                <td className="red">{formatAmount(line.price)}</td>
                <td>{formatQuantity(line.quantity)}</td>
                <td className="blue">{formatAmount(line.total)}</td>
              </tr>
            ))
          ) : lines.length > 1 ? (
            lines.map((line, idx) => (
              <tr key={idx}>
                <td>{line}</td>
                <td>بند</td>
                <td className="red">{idx === 0 ? formatAmount(entry.amount) : "—"}</td>
                <td>1</td>
                <td className="blue">{idx === 0 ? formatAmount(entry.amount) : "—"}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td>{lines[0] || entry.typeLabel}</td>
              <td>عملية</td>
              <td className="red">{formatAmount(entry.amount)}</td>
              <td>1</td>
              <td className="blue">{formatAmount(entry.amount)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="cash-invoice-summary-flow">
        {entry.headerDiscount != null && entry.headerDiscount !== 0 ? (
          <div data-testid="cash-invoice-header-discount">
            <strong>خصم الفاتورة المسجل</strong>
            <bdi>{formatAmount(entry.headerDiscount)}</bdi>
            <small>الإجمالي هو المبلغ الأصلي للمستند</small>
          </div>
        ) : null}
        <div>
          <strong>الكمية</strong>
          <bdi data-testid="cash-invoice-quantity-total">{formatAmount(totalQuantity)}</bdi>
        </div>
        <div>
          <strong>الإجمالي</strong>
          <bdi className="blue" data-testid="cash-invoice-grand-total">
            {formatAmount(entry.amount)}
          </bdi>
        </div>
      </div>
      <p className="cash-invoice-total-words cash-invoice-total-words-flow" data-testid="cash-invoice-tafqeet">
        {tafqeetText}
        {footerNote ? ` — ${footerNote}` : ""}
      </p>
      <footer className="cash-invoice-document-footer cash-invoice-document-footer-flow">
        <time dateTime={generatedAt.toISOString()}>{stamp}</time>
        <span dir="rtl">صفحة 1 | {companyName}</span>
      </footer>
    </article>
  );
}
