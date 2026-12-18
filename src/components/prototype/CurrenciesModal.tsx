import { matchesArabicSearch, normalizeArabicSearch } from "../../accounting";
import { DeleteRecordDialog } from "../../components/DeleteRecordDialog";
import { deleteCurrencyRecord, saveCurrencyRecord } from "../../firebase";
import { KeyboardInput, useKeyboard } from "../../mobile";
import type { CurrencyRecord } from "../../types";
import { formNumber } from "../../utils/financialInput.ts";
import { triggerHaptic } from "../../utils/haptics";
import { useWorkspace } from "./WorkspaceContext";
import { Cross2Icon } from "@radix-ui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";

export function CurrenciesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingCurrency, setEditingCurrency] = useState<CurrencyRecord | null>(null);
  const [name, setName] = useState("");
  const [sellRate, setSellRate] = useState("1");
  const [buyRate, setBuyRate] = useState("1");
  const [subUnit, setSubUnit] = useState("");
  const [symbol, setSymbol] = useState("");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<CurrencyRecord | null>(null);

  const currenciesList = useMemo<CurrencyRecord[]>(
    () =>
      ctx.currencies.length > 0
        ? ctx.currencies
        : [
            {
              id: 1,
              code: "ريال",
              name: "ريال",
              symbol: "_",
              ratePrimary: 1,
              rateSecondary: 1,
              nameSecondary: "",
              legacyId: 1,
            },
          ],
    [ctx.currencies],
  );

  useEffect(() => {
    if (!open) return;
    if (selectedId == null && currenciesList.length > 0) {
      setSelectedId(currenciesList[0].id);
    }
  }, [currenciesList, open, selectedId]);

  const filteredCurrencies = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return currenciesList;
    return currenciesList.filter((c) =>
      matchesArabicSearch(`${c.legacyId ?? c.id} ${c.name} ${c.nameSecondary} ${c.symbol}`, q),
    );
  }, [currenciesList, query]);

  const resetForm = useCallback(() => {
    keyboard.hide();
    setEditingCurrency(null);
    setName("");
    setSellRate("1");
    setBuyRate("1");
    setSubUnit("");
    setSymbol("");
  }, [keyboard]);

  const loadRowForEdit = useCallback(
    (c: CurrencyRecord) => {
      setSelectedId(c.id);
      setEditingCurrency(c);
      setName(c.name);
      setSellRate(String(c.ratePrimary ?? 1));
      setBuyRate(String(c.rateSecondary ?? 1));
      setSubUnit(c.nameSecondary ?? "");
      setSymbol(c.symbol ?? "");
    },
    [],
  );

  const handleSave = async (isEditButton: boolean) => {
    keyboard.hide();
    const cleanName = name.trim();
    if (!cleanName) {
      if (isEditButton && selectedId != null) {
        const target = currenciesList.find((c) => c.id === selectedId);
        if (target) {
          loadRowForEdit(target);
          ctx.showToast(`تم تحميل عملة «${target.name}» للتعديل`);
          return;
        }
      }
      triggerHaptic("warning");
      ctx.showToast("يرجى إدخال اسم العملة أولًا");
      return;
    }
    const parsedSell = formNumber(sellRate);
    const parsedBuy = formNumber(buyRate);
    if (parsedSell === null || parsedSell <= 0 || parsedBuy === null || parsedBuy <= 0) {
      ctx.showToast("أدخل سعر شراء وبيع أكبر من صفر.");
      return;
    }
    setSaving(true);
    try {
      const targetId = isEditButton ? (editingCurrency?.id ?? selectedId ?? undefined) : editingCurrency?.id;
      const updated = await saveCurrencyRecord(ctx.uid, {
        id: targetId,
        name: cleanName,
        symbol: symbol.trim() || "_",
        nameSecondary: subUnit.trim(),
        ratePrimary: parsedSell,
        rateSecondary: parsedBuy,
      });
      const savedRow = updated.find((c) => c.name === cleanName) ?? updated[updated.length - 1];
      if (savedRow) setSelectedId(savedRow.id);
      triggerHaptic("success");
      ctx.showToast(targetId ? `تم تعديل العملة: ${cleanName}` : `تم حفظ العملة: ${cleanName}`);
      resetForm();
    } catch (err) {
      triggerHaptic("warning");
      ctx.showToast(err instanceof Error ? err.message : "تعذر حفظ العملة");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = useCallback(async () => {
    keyboard.hide();
    const targetId = editingCurrency?.id ?? selectedId;
    const target = currenciesList.find((c) => c.id === targetId);
    if (!target) {
      ctx.showToast("حدد عملة من الجدول أولًا");
      return;
    }
    setDeleting(target);
  }, [ctx, currenciesList, editingCurrency?.id, keyboard, selectedId]);

  if (!open) return null;

  return (<>
    <div
      className="center-modal-layer"
      data-testid="currencies-modal"
      onKeyDown={(e) => {
        if (e.key === "F2") {
          e.preventDefault();
          const target = currenciesList.find((c) => c.id === selectedId);
          if (target) loadRowForEdit(target);
        } else if (e.key === "Delete" && document.activeElement?.tagName !== "INPUT") {
          e.preventDefault();
          void handleDeleteSelected();
        }
      }}
    >
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق نافذة العملات" />
      <section
        className="currencies-window-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="currencies-window-title"
      >
        <div className="currencies-win-chrome">
          <span className="currencies-win-caption">العملات</span>
          <button
            type="button"
            className="currencies-win-close"
            onClick={onClose}
            aria-label="إغلاق العملات"
          >
            <Cross2Icon />
          </button>
        </div>

        <header className="currencies-blue-banner">
          <h2 id="currencies-window-title">العمـــــــلات</h2>
        </header>

        <div className="currencies-form-wrap">
          <div className="currencies-form-section-title">بيانات العملة</div>
          <div className="currencies-form-box">
            <div className="currencies-form-row row-1">
              <label className="currencies-field">
                <span className="currencies-tag">إسم العملة</span>
                <KeyboardInput
                  data-testid="currency-name-input"
                  aria-label="إسم العملة"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="currencies-field rate">
                <span className="currencies-tag">سعر البيع</span>
                <KeyboardInput
                  data-testid="currency-sell-rate-input"
                  aria-label="سعر البيع"
                  inputMode="decimal"
                  value={sellRate}
                  onChange={(e) => setSellRate(e.target.value)}
                />
              </label>
              <label className="currencies-field rate">
                <span className="currencies-tag">سعر الشراء</span>
                <KeyboardInput
                  data-testid="currency-buy-rate-input"
                  aria-label="سعر الشراء"
                  inputMode="decimal"
                  value={buyRate}
                  onChange={(e) => setBuyRate(e.target.value)}
                />
              </label>
            </div>

            <div className="currencies-form-row row-2">
              <label className="currencies-field">
                <span className="currencies-tag">تجزئة العملة</span>
                <KeyboardInput
                  data-testid="currency-subunit-input"
                  aria-label="تجزئة العملة"
                  value={subUnit}
                  onChange={(e) => setSubUnit(e.target.value)}
                />
              </label>
              <label className="currencies-field wide">
                <span className="currencies-tag">إختصار العملة</span>
                <KeyboardInput
                  data-testid="currency-symbol-input"
                  aria-label="إختصار العملة"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                />
              </label>
            </div>

            <div className="currencies-form-row row-3">
              <label className="currencies-field search">
                <span className="currencies-tag">بحث</span>
                <KeyboardInput
                  data-testid="currency-search-input"
                  aria-label="بحث العملات"
                  placeholder="ابحث بالاسم أو الرمز..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    className="nasqo-search-clear-btn"
                    aria-label="مسح بحث العملات"
                    onClick={() => setQuery("")}
                  >
                    <Cross2Icon />
                  </button>
                ) : null}
              </label>
              <div className="currencies-actions">
                <button
                  type="button"
                  className="curr-btn save"
                  data-testid="currency-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                >
                  حفظ
                </button>
                <button
                  type="button"
                  className="curr-btn edit"
                  data-testid="currency-edit-btn"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                >
                  تعديل
                </button>
                <button
                  type="button"
                  className="curr-btn cancel"
                  data-testid="currency-cancel-btn"
                  onClick={resetForm}
                >
                  الغاء الأمر
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="currencies-table-area">
          <table className="currencies-grid-table" data-testid="currencies-table">
            <thead>
              <tr>
                <th scope="col" className="col-num">الرقم</th>
                <th scope="col" className="col-name">اسم العملة</th>
                <th scope="col" className="col-sub">تجزئة العملة</th>
                <th scope="col" className="col-sym">رمز العملة</th>
                <th scope="col" className="col-rate">سعر البيع</th>
                <th scope="col" className="col-rate">سعر الشراء</th>
              </tr>
            </thead>
            <tbody>
              {filteredCurrencies.map((c, idx) => {
                const isSelected = selectedId === c.id;
                return (
                  <tr
                    key={c.id}
                    data-testid={`currency-row-${c.name}`}
                    className={isSelected ? "selected" : undefined}
                    onClick={() => loadRowForEdit(c)}
                  >
                    <td>{c.legacyId ?? idx + 1}</td>
                    <td className="curr-name-cell">{c.name}</td>
                    <td>{c.nameSecondary}</td>
                    <td>{c.symbol || "_"}</td>
                    <td>{c.ratePrimary}</td>
                    <td>{c.rateSecondary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="currencies-footer-bar">
          <button
            type="button"
            className="currencies-footer-hint"
            onClick={() => {
              const target = currenciesList.find((c) => c.id === selectedId);
              if (target) loadRowForEdit(target);
            }}
          >
            تعديل العملة المحددة
          </button>
          <button
            type="button"
            className="currencies-footer-hint"
            data-testid="currency-delete-btn"
            onClick={() => void handleDeleteSelected()}
          >
            حذف العملة المحددة
          </button>

        </footer>
      </section>
    </div>
    {deleting && <DeleteRecordDialog name={deleting.name}
      onDelete={async () => { await deleteCurrencyRecord(ctx.uid, deleting.id); }}
      onClose={() => setDeleting(null)}
      onDeleted={() => { setDeleting(null); setSelectedId(null); resetForm(); ctx.showToast("تم حذف العملة"); }} />}
  </>);
}
