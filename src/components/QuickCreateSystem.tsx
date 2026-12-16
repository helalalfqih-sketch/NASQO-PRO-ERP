import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { PlusIcon } from "@radix-ui/react-icons";
import { KeyboardInput, useKeyboard } from "../mobile";
import { useBackLayer } from "../hybrid/backCoordinator";
import { assertMasterOnlyItemCandidate } from "../utils/catalogEntryContract";
import { formNumber } from "../utils/financialInput";
import { triggerHaptic } from "../utils/haptics";
import { maxNumericField, matchesArabicSearch, normalizeArabicSearch } from "../accounting";
import { categoryTitle } from "../utils/accountPresentation";
import {
  ACCOUNT_CATEGORIES,
  type AccountCategory,
  type AccountGroupRecord,
  type CurrencyCode,
  type CurrencyRecord,
  type InventoryItemRecord,
  type WarehouseRecord,
} from "../types";
import { ReferenceManagerDialog } from "./ReferenceManagerDialog";
import {
  canCreateQuickEntity,
  captureParentFocus,
  MAX_QUICK_CREATE_DEPTH,
  QUICK_CREATE_FIELD_REGISTRY,
  restoreParentFocus,
  type QuickCreateEntityKind,
  type QuickCreateFieldClassification,
  type QuickCreateFieldDescriptor,
  type QuickCreateResult,
} from "../utils/quickCreateRegistry";

export {
  canCreateQuickEntity,
  captureParentFocus,
  MAX_QUICK_CREATE_DEPTH,
  QUICK_CREATE_FIELD_REGISTRY,
  restoreParentFocus,
  type QuickCreateEntityKind,
  type QuickCreateFieldClassification,
  type QuickCreateFieldDescriptor,
  type QuickCreateResult,
};

export function QuickCreateButton({
  ariaLabel,
  title,
  entityKind,
  onClick,
  disabled = false,
  busy = false,
  blockedReason,
  testId,
  variant = "icon",
  label,
}: {
  ariaLabel: string;
  title?: string;
  entityKind: QuickCreateEntityKind;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  blockedReason?: string;
  testId?: string;
  variant?: "icon" | "pill";
  label?: string;
}) {
  const isDisabled = disabled || busy;
  return (
    <button
      type="button"
      className={`nasqo-quick-create-btn${variant === "pill" ? " is-pill" : ""}${busy ? " is-busy" : ""}`}
      data-testid={testId}
      data-quick-create-entity={entityKind}
      aria-label={ariaLabel}
      title={blockedReason || title || ariaLabel}
      disabled={isDisabled}
      onClick={(e) => {
        e.stopPropagation();
        if (isDisabled) return;
        triggerHaptic("light");
        onClick();
      }}
    >
      {busy ? <span className="nasqo-qc-spinner" aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}
      {label ? <span>{label}</span> : null}
    </button>
  );
}

export function QuickCreateField({
  children,
  buttonAriaLabel,
  entityKind,
  onQuickCreate,
  disabled = false,
  busy = false,
  blockedReason,
  testId,
  className = "",
}: {
  children: ReactNode;
  buttonAriaLabel: string;
  entityKind: QuickCreateEntityKind;
  onQuickCreate?: () => void;
  disabled?: boolean;
  busy?: boolean;
  blockedReason?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <div className={`nasqo-quick-create-field${className ? ` ${className}` : ""}`}>
      <div className="nasqo-quick-create-control">{children}</div>
      {onQuickCreate ? (
        <QuickCreateButton
          ariaLabel={buttonAriaLabel}
          entityKind={entityKind}
          onClick={onQuickCreate}
          disabled={disabled}
          busy={busy}
          blockedReason={blockedReason}
          testId={testId}
        />
      ) : null}
    </div>
  );
}

/**
 * Stackable Reference Dialog for Warehouses (supports selecting an existing warehouse
 * or creating a new one without dismissing the parent modal/workflow).
 */
export function ReferenceWarehouseDialog({
  warehouses,
  blocked = false,
  onSelect,
  onCreateWarehouse,
  onClose,
}: {
  warehouses: readonly WarehouseRecord[];
  blocked?: boolean;
  onSelect?: (warehouseId: string) => void;
  onCreateWarehouse: (draft: { name: string; details: string; isDefault: boolean; codeNumber: number }) => Promise<string>;
  onClose: () => void;
}) {
  const keyboard = useKeyboard();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gate = useRef(false);

  const handleBack = useCallback(() => {
    if (gate.current) return;
    keyboard.hide();
    setError("");
    if (creating) {
      setCreating(false);
    } else {
      onClose();
    }
  }, [creating, keyboard, onClose]);

  useBackLayer(!blocked, () => {
    handleBack();
    return true;
  }, 140);

  const filtered = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return warehouses;
    return warehouses.filter((w) => matchesArabicSearch(`${w.name} ${w.details} ${w.codeNumber}`, q));
  }, [query, warehouses]);

  async function saveNew() {
    if (gate.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("أدخل اسم المخزن الجديد.");
      return;
    }
    const normalized = normalizeArabicSearch(trimmed);
    if (warehouses.some((w) => normalizeArabicSearch(w.name) === normalized)) {
      setError(`المخزن «${trimmed}» موجود مسبقًا.`);
      return;
    }
    gate.current = true;
    setBusy(true);
    setError("");
    keyboard.hide();
    try {
      const codeNumber = maxNumericField(warehouses, (w) => w.codeNumber, 0) + 1;
      const newId = await onCreateWarehouse({
        name: trimmed,
        details: details.trim(),
        isDefault,
        codeNumber,
      });
      if (onSelect) {
        onSelect(newId);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ المخزن الجديد.");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }

  return (
    <ReferenceManagerDialog
      title={creating ? "إضافة مخزن جديد" : "اختيار أو إضافة مخزن"}
      description="إنشاء مخزن جديد لا يرحّل أرصدة مخزنية أو قيودًا مالية تلقائيًا، ويعود مباشرة للمستند المفتوح."
      onClose={handleBack}
      busy={busy}
      hidden={blocked}
      testId="warehouse-reference-manager"
      footer={
        <>
          <button type="button" className="reference-button secondary" disabled={busy} onClick={handleBack}>
            {creating ? "رجوع للقائمة" : "إلغاء"}
          </button>
          {creating ? (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-warehouse-save-btn"
              disabled={busy || !name.trim()}
              onClick={() => void saveNew()}
            >
              {busy ? "جارٍ الحفظ..." : onSelect ? "حفظ واختيار" : "حفظ المخزن"}
            </button>
          ) : (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-warehouse-new-btn"
              onClick={() => {
                setError("");
                setCreating(true);
              }}
            >
              + مخزن جديد
            </button>
          )}
        </>
      }
    >
      {creating ? (
        <fieldset className="reference-manager-fields" disabled={busy}>
          <label className="reference-field">
            <span>اسم المخزن *</span>
            <KeyboardInput
              aria-label="اسم المخزن الجديد"
              data-testid="qc-warehouse-name-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
              placeholder="مثال: المستودع الرئيسي"
            />
          </label>
          <label className="reference-field">
            <span>الموقع / الوصف (اختياري)</span>
            <KeyboardInput
              aria-label="تفاصيل المخزن الجديد"
              data-testid="qc-warehouse-details-input"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="العنوان أو الملاحظات"
            />
          </label>
          <label className="wide-toggle">
            <span>تعيين كمخزن افتراضي</span>
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
          </label>
        </fieldset>
      ) : (
        <>
          <label className="reference-field">
            <span>بحث عن مخزن</span>
            <KeyboardInput
              aria-label="بحث عن مخزن"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو الرقم..."
            />
          </label>
          <div className="reference-manager-list">
            {filtered.map((w) => (
              <article className="reference-manager-row" key={w.id}>
                <div className="reference-row-heading">
                  <strong>{w.name}</strong>
                  <span>{w.isDefault ? "افتراضي" : `#${w.codeNumber}`}</span>
                </div>
                <div className="reference-row-actions">
                  {onSelect ? (
                    <button
                      type="button"
                      className="reference-button primary"
                      onClick={() => {
                        keyboard.hide();
                        onSelect(w.id);
                        onClose();
                      }}
                    >
                      اختيار والعودة
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
            {filtered.length === 0 ? (
              <p className="reference-empty">لا توجد مخازن مطابقة. اضغط «+ مخزن جديد» لإضافته الآن.</p>
            ) : null}
          </div>
        </>
      )}
      {error ? (
        <p className="reference-error" role="alert">
          {error}
        </p>
      ) : null}
    </ReferenceManagerDialog>
  );
}

/**
 * Stackable Reference Dialog for Currencies (can safely sit above invoices, vouchers,
 * accounts, cashboxes, and catalog item cards).
 */
export function ReferenceCurrencyDialog({
  currencies,
  valueMode = "code",
  initialName,
  blocked = false,
  onSelect,
  onSaveCurrency,
  onClose,
}: {
  currencies: readonly CurrencyRecord[];
  valueMode?: "code" | "nameAr";
  initialName?: string;
  blocked?: boolean;
  onSelect?: (currencyValue: string) => void;
  onSaveCurrency: (draft: {
    name: string;
    symbol: string;
    nameSecondary: string;
    ratePrimary: number;
    rateSecondary: number;
  }) => Promise<CurrencyRecord[]>;
  onClose: () => void;
}) {
  const keyboard = useKeyboard();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(() => Boolean(initialName?.trim()));
  const [name, setName] = useState(() => initialName?.trim() ?? "");
  const [symbol, setSymbol] = useState("");
  const [subUnit, setSubUnit] = useState("");
  const [sellRate, setSellRate] = useState("1");
  const [buyRate, setBuyRate] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gate = useRef(false);

  const handleBack = useCallback(() => {
    if (gate.current) return;
    keyboard.hide();
    setError("");
    if (creating) {
      setCreating(false);
    } else {
      onClose();
    }
  }, [creating, keyboard, onClose]);

  useBackLayer(!blocked, () => {
    handleBack();
    return true;
  }, 170);

  const filtered = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return currencies;
    return currencies.filter((c) => matchesArabicSearch(`${c.name} ${c.code} ${c.symbol}`, q));
  }, [currencies, query]);

  async function saveNew() {
    if (gate.current) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError("أدخل اسم العملة أولًا.");
      return;
    }
    const normalized = normalizeArabicSearch(cleanName);
    if (
      currencies.some(
        (c) => normalizeArabicSearch(c.name) === normalized || normalizeArabicSearch(c.code) === normalized,
      )
    ) {
      setError(`العملة «${cleanName}» مسجلة مسبقًا.`);
      return;
    }
    const rPrimary = formNumber(sellRate, 1);
    const rSecondary = formNumber(buyRate, 1);
    if (!rPrimary || rPrimary <= 0 || !rSecondary || rSecondary <= 0) {
      setError("سعر الصرف يجب أن يكون رقمًا موجبًا.");
      return;
    }
    gate.current = true;
    setBusy(true);
    setError("");
    keyboard.hide();
    try {
      const updatedList = await onSaveCurrency({
        name: cleanName,
        symbol: symbol.trim() || cleanName,
        nameSecondary: subUnit.trim(),
        ratePrimary: rPrimary,
        rateSecondary: rSecondary,
      });
      const created = updatedList.find((c) => normalizeArabicSearch(c.name) === normalized);
      const selectedValue =
        valueMode === "nameAr" ? (created?.name ?? cleanName) : (created?.code ?? created?.name ?? cleanName);
      if (onSelect) {
        onSelect(selectedValue);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ العملة الجديدة.");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }

  return (
    <ReferenceManagerDialog
      title={creating ? "إضافة عملة جديدة" : "اختيار أو إضافة عملة"}
      description="تُضاف العملة إلى دليل العملات في قاعدة البيانات وتُختار فورًا في المستند الحالي."
      onClose={handleBack}
      busy={busy}
      hidden={blocked}
      testId="currency-reference-manager"
      footer={
        <>
          <button type="button" className="reference-button secondary" disabled={busy} onClick={handleBack}>
            {creating ? "رجوع للقائمة" : "إلغاء"}
          </button>
          {creating ? (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-currency-save-btn"
              disabled={busy || !name.trim()}
              onClick={() => void saveNew()}
            >
              {busy ? "جارٍ الحفظ..." : onSelect ? "حفظ واختيار" : "حفظ العملة"}
            </button>
          ) : (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-currency-new-btn"
              onClick={() => {
                setError("");
                setCreating(true);
              }}
            >
              + عملة جديدة
            </button>
          )}
        </>
      }
    >
      {creating ? (
        <fieldset className="reference-manager-fields" disabled={busy}>
          <label className="reference-field">
            <span>اسم العملة *</span>
            <KeyboardInput
              aria-label="اسم العملة الجديدة"
              data-testid="qc-currency-name-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
              placeholder="مثال: يورو أو دولار أمريكي"
            />
          </label>
          <label className="reference-field">
            <span>الرمز المختصر</span>
            <KeyboardInput
              aria-label="رمز العملة الجديدة"
              data-testid="qc-currency-symbol-input"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="مثال: EUR / USD"
            />
          </label>
          <label className="reference-field">
            <span>الفكة / الوحدة الفرعية (اختياري)</span>
            <KeyboardInput
              aria-label="الوحدة الفرعية للعملة"
              value={subUnit}
              onChange={(e) => setSubUnit(e.target.value)}
              placeholder="مثال: سنت / فلس"
            />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <label className="reference-field">
              <span>سعر البيع</span>
              <KeyboardInput
                aria-label="سعر صرف البيع"
                inputMode="decimal"
                value={sellRate}
                onChange={(e) => setSellRate(e.target.value)}
              />
            </label>
            <label className="reference-field">
              <span>سعر الشراء</span>
              <KeyboardInput
                aria-label="سعر صرف الشراء"
                inputMode="decimal"
                value={buyRate}
                onChange={(e) => setBuyRate(e.target.value)}
              />
            </label>
          </div>
        </fieldset>
      ) : (
        <>
          <label className="reference-field">
            <span>بحث عن عملة</span>
            <KeyboardInput
              aria-label="بحث عن عملة"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث باسم العملة أو الرمز..."
            />
          </label>
          <div className="reference-manager-list">
            {filtered.map((c) => {
              const targetVal = valueMode === "nameAr" ? c.name : (c.code || c.name);
              return (
                <article className="reference-manager-row" key={c.id}>
                  <div className="reference-row-heading">
                    <strong>{c.name}</strong>
                    <span>{c.symbol && c.symbol !== "_" ? c.symbol : `صرف ${c.ratePrimary ?? 1}`}</span>
                  </div>
                  <div className="reference-row-actions">
                    {onSelect ? (
                      <button
                        type="button"
                        className="reference-button primary"
                        onClick={() => {
                          keyboard.hide();
                          onSelect(targetVal);
                          onClose();
                        }}
                      >
                        اختيار والعودة
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
      {error ? (
        <p className="reference-error" role="alert">
          {error}
        </p>
      ) : null}
    </ReferenceManagerDialog>
  );
}

/**
 * Stackable Reference Dialog for Account Groups (supports selecting or creating
 * a new account group without closing AccountCreateModal or Settings).
 */
export function ReferenceAccountGroupDialog({
  groups,
  currencyCodes,
  defaultCurrency,
  blocked = false,
  onSelect,
  onSaveGroup,
  onQuickCreateCurrency,
  onClose,
}: {
  groups: readonly AccountGroupRecord[];
  currencyCodes: readonly CurrencyCode[];
  defaultCurrency: CurrencyCode;
  blocked?: boolean;
  onSelect?: (groupId: number) => void;
  onSaveGroup: (draft: { name: string; category: AccountCategory; currencyCode: CurrencyCode }) => Promise<AccountGroupRecord>;
  onQuickCreateCurrency?: (onCreated: (currency: string) => void) => void;
  onClose: () => void;
}) {
  const keyboard = useKeyboard();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<AccountCategory>("clients");
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>(defaultCurrency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gate = useRef(false);

  const handleBack = useCallback(() => {
    if (gate.current) return;
    keyboard.hide();
    setError("");
    if (creating) {
      setCreating(false);
    } else {
      onClose();
    }
  }, [creating, keyboard, onClose]);

  useBackLayer(!blocked, () => {
    handleBack();
    return true;
  }, 145);

  const filtered = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return groups;
    return groups.filter((g) => matchesArabicSearch(`${g.name} ${categoryTitle(g.category)} ${g.currencyCode}`, q));
  }, [groups, query]);

  async function saveNew() {
    if (gate.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("أدخل اسم مجموعة الحسابات أولًا.");
      return;
    }
    const normalized = normalizeArabicSearch(trimmed);
    if (groups.some((g) => normalizeArabicSearch(g.name) === normalized)) {
      setError(`المجموعة «${trimmed}» موجودة مسبقًا.`);
      return;
    }
    gate.current = true;
    setBusy(true);
    setError("");
    keyboard.hide();
    try {
      const saved = await onSaveGroup({
        name: trimmed,
        category,
        currencyCode,
      });
      if (onSelect) {
        onSelect(saved.id);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ مجموعة الحسابات.");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }

  return (
    <ReferenceManagerDialog
      title={creating ? "إضافة مجموعة حسابات" : "اختيار أو إضافة مجموعة"}
      description="تنظيم الحسابات في مجموعات لا يُنشئ أرصدة افتتاحية أو قيودًا مالية."
      onClose={handleBack}
      busy={busy}
      hidden={blocked}
      testId="account-group-reference-manager"
      footer={
        <>
          <button type="button" className="reference-button secondary" disabled={busy} onClick={handleBack}>
            {creating ? "رجوع للقائمة" : "إلغاء"}
          </button>
          {creating ? (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-group-save-btn"
              disabled={busy || !name.trim()}
              onClick={() => void saveNew()}
            >
              {busy ? "جارٍ الحفظ..." : onSelect ? "حفظ واختيار" : "حفظ المجموعة"}
            </button>
          ) : (
            <button
              type="button"
              className="reference-button primary"
              data-testid="qc-group-new-btn"
              onClick={() => {
                setError("");
                setCreating(true);
              }}
            >
              + مجموعة جديدة
            </button>
          )}
        </>
      }
    >
      {creating ? (
        <fieldset className="reference-manager-fields" disabled={busy}>
          <label className="reference-field">
            <span>اسم المجموعة *</span>
            <KeyboardInput
              aria-label="اسم المجموعة الجديدة"
              data-testid="qc-group-name-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError("");
              }}
              placeholder="مثال: عملاء التجزئة"
            />
          </label>
          <label className="reference-field">
            <span>التصنيف</span>
            <select
              aria-label="تصنيف المجموعة"
              value={category}
              onChange={(e) => setCategory(e.target.value as AccountCategory)}
            >
              {ACCOUNT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {categoryTitle(cat)}
                </option>
              ))}
            </select>
          </label>
          <label className="reference-field">
            <span>العملة الافتراضية</span>
            <QuickCreateField
              entityKind="currency"
              buttonAriaLabel="إضافة عملة سريعة للمجموعة"
              onQuickCreate={onQuickCreateCurrency ? () => onQuickCreateCurrency((code) => setCurrencyCode(code)) : undefined}
              testId="qc-group-currency-add"
            >
              <select
                aria-label="عملة المجموعة الافتراضية"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
              >
                {currencyCodes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </QuickCreateField>
          </label>
        </fieldset>
      ) : (
        <>
          <label className="reference-field">
            <span>بحث عن مجموعة</span>
            <KeyboardInput
              aria-label="بحث عن مجموعة حسابات"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو التصنيف..."
            />
          </label>
          <div className="reference-manager-list">
            {filtered.map((g) => (
              <article className="reference-manager-row" key={g.id}>
                <div className="reference-row-heading">
                  <strong>{g.name}</strong>
                  <span>
                    {categoryTitle(g.category)} · {g.currencyCode}
                  </span>
                </div>
                <div className="reference-row-actions">
                  {onSelect ? (
                    <button
                      type="button"
                      className="reference-button primary"
                      onClick={() => {
                        keyboard.hide();
                        onSelect(g.id);
                        onClose();
                      }}
                    >
                      اختيار والعودة
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
            {filtered.length === 0 ? (
              <p className="reference-empty">لا توجد مجموعات مطابقة. اضغط «+ مجموعة جديدة» للإضافة.</p>
            ) : null}
          </div>
        </>
      )}
      {error ? (
        <p className="reference-error" role="alert">
          {error}
        </p>
      ) : null}
    </ReferenceManagerDialog>
  );
}

/**
 * Stackable Reference Dialog for Master-Only Catalog Item Creation
 * (`quantity = 0`, `avgCost = 0`, editable `defaultPurchasePrice` and `sellingPrice`,
 * zero inventory movements and zero accounting entries).
 */
export function ReferenceItemCreateDialog({
  existingItems,
  defaultCurrency,
  currencyCodes,
  defaultWarehouseId,
  initialName = "",
  blocked = false,
  onCreateItem,
  onQuickCreateCurrency,
  onClose,
}: {
  existingItems: readonly InventoryItemRecord[];
  defaultCurrency: CurrencyCode;
  currencyCodes: readonly CurrencyCode[];
  defaultWarehouseId?: string;
  initialName?: string;
  blocked?: boolean;
  onCreateItem: (
    candidate: Partial<InventoryItemRecord> & { name: string; warehouseId?: string },
  ) => Promise<InventoryItemRecord | undefined>;
  onQuickCreateCurrency?: (onCreated: (currency: string) => void) => void;
  onClose: () => void;
}) {
  const keyboard = useKeyboard();
  const titleId = useId();
  const [name, setName] = useState(initialName);
  const [sku, setSku] = useState("");
  const [unit, setUnit] = useState("حبة");
  const [defaultPurchasePrice, setDefaultPurchasePrice] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>(defaultCurrency);
  const [unit2, setUnit2] = useState("");
  const [count2, setCount2] = useState("");
  const [sprice2, setSprice2] = useState("");
  const [minThreshold, setMinThreshold] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gate = useRef(false);

  const handleBack = useCallback(() => {
    if (gate.current) return;
    keyboard.hide();
    onClose();
  }, [keyboard, onClose]);

  useBackLayer(!blocked, () => {
    handleBack();
    return true;
  }, 155);

  useEffect(() => {
    if (initialName && !name) {
      setName(initialName);
    }
  }, [initialName, name]);

  async function saveNewItem() {
    if (gate.current) return;
    const trimmedName = name.trim();
    const trimmedUnit = unit.trim() || "حبة";
    const trimmedSku = sku.trim();
    if (!trimmedName) {
      setError("أدخل اسم الصنف الجديد أولًا.");
      return;
    }
    const normName = normalizeArabicSearch(trimmedName);
    const duplicateName = existingItems.find((item) => normalizeArabicSearch(item.name) === normName);
    if (duplicateName) {
      setError(`الصنف «${trimmedName}» موجود مسبقًا في دليل الأصناف.`);
      return;
    }
    if (trimmedSku) {
      const duplicateSku = existingItems.find((item) => (item.sku ?? "").trim() === trimmedSku);
      if (duplicateSku) {
        setError(`الباركود «${trimmedSku}» مستخدم بالفعل للصنف «${duplicateSku.name}».`);
        return;
      }
    }

    const parsedSell = sellingPrice.trim() ? formNumber(sellingPrice, 0) : 0;
    if (parsedSell === null || parsedSell < 0) {
      setError("سعر البيع الافتراضي يجب أن يكون رقمًا غير سالب.");
      return;
    }

    const parsedPurchase = defaultPurchasePrice.trim() ? formNumber(defaultPurchasePrice, 0) : null;
    if (defaultPurchasePrice.trim() && (parsedPurchase === null || parsedPurchase < 0)) {
      setError("سعر الشراء الافتراضي يجب أن يكون رقمًا غير سالب.");
      return;
    }

    let parsedCount2: number | undefined;
    let parsedSprice2: number | undefined;
    if (unit2.trim()) {
      if (unit2.trim() === trimmedUnit) {
        setError("اسم الوحدة ٢ يجب أن يختلف عن الوحدة الأساسية.");
        return;
      }
      const c2 = formNumber(count2, 0);
      if (c2 === null || !Number.isInteger(c2) || c2 < 1) {
        setError("أدخل معامل تحويل صحيحًا موجبًا للوحدة ٢.");
        return;
      }
      parsedCount2 = c2;
      if (sprice2.trim()) {
        const sp2 = formNumber(sprice2, 0);
        if (sp2 === null || sp2 < 0) {
          setError("سعر بيع الوحدة ٢ غير صالح.");
          return;
        }
        parsedSprice2 = sp2;
      }
    }

    const parsedMin = minThreshold.trim() ? formNumber(minThreshold, 0) : undefined;
    if (minThreshold.trim() && (parsedMin === null || parsedMin === undefined || parsedMin < 0)) {
      setError("حد التنبيه يجب أن يكون رقمًا غير سالب.");
      return;
    }

    gate.current = true;
    setBusy(true);
    setError("");
    keyboard.hide();

    try {
      const candidate = assertMasterOnlyItemCandidate({
        name: trimmedName,
        sku: trimmedSku || undefined,
        unit: trimmedUnit,
        quantity: 0,
        avgCost: 0,
        defaultPurchasePrice: parsedPurchase,
        sellingPrice: parsedSell,
        currencyCode,
        defaultUnit: 1,
        isActive: true,
        catalogOnly: true,
        warehouseId: defaultWarehouseId,
        ...(parsedMin !== undefined && parsedMin !== null ? { minThreshold: parsedMin } : {}),
        ...(unit2.trim()
          ? {
              unit2: unit2.trim(),
              count2: parsedCount2,
              ...(parsedSprice2 !== undefined ? { sprice2: parsedSprice2 } : {}),
            }
          : {}),
      });
      await onCreateItem(candidate);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ بطاقة الصنف.");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }

  return (
    <ReferenceManagerDialog
      title="إضافة بطاقة صنف سريعة"
      description="تُحفظ بطاقة الصنف فقط برصيد 0 وتكلفة متوسطة 0 دون أي حركة مخزنية أو قيد محاسبي تلقائي."
      onClose={handleBack}
      busy={busy}
      hidden={blocked}
      testId="item-reference-manager"
      footer={
        <>
          <button type="button" className="reference-button secondary" disabled={busy} onClick={handleBack}>
            إلغاء
          </button>
          <button
            type="button"
            className="reference-button primary"
            data-testid="qc-item-save-btn"
            disabled={busy || !name.trim()}
            onClick={() => void saveNewItem()}
          >
            {busy ? "جارٍ الحفظ..." : "حفظ الصنف وإضافته"}
          </button>
        </>
      }
    >
      <fieldset className="reference-manager-fields" disabled={busy} aria-labelledby={titleId}>
        <label className="reference-field">
          <span id={titleId}>اسم الصنف *</span>
          <KeyboardInput
            aria-label="اسم الصنف الجديد"
            data-testid="qc-item-name-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
            placeholder="أدخل اسم الصنف"
          />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
          <label className="reference-field">
            <span>الباركود (اختياري)</span>
            <KeyboardInput
              aria-label="باركود الصنف"
              data-testid="qc-item-sku-input"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="00123"
            />
          </label>
          <label className="reference-field">
            <span>الوحدة الأساسية *</span>
            <KeyboardInput
              aria-label="الوحدة الأساسية"
              data-testid="qc-item-unit-input"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="حبة"
            />
          </label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
          <label className="reference-field">
            <span>سعر الشراء الافتراضي</span>
            <KeyboardInput
              aria-label="سعر الشراء الافتراضي للصنف"
              data-testid="qc-item-purchase-input"
              inputMode="decimal"
              value={defaultPurchasePrice}
              onChange={(e) => setDefaultPurchasePrice(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="reference-field">
            <span>سعر البيع الافتراضي</span>
            <KeyboardInput
              aria-label="سعر البيع الافتراضي للصنف"
              data-testid="qc-item-sale-input"
              inputMode="decimal"
              value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)}
              placeholder="0"
            />
          </label>
        </div>
        <label className="reference-field">
          <span>عملة الصنف</span>
          <QuickCreateField
            entityKind="currency"
            buttonAriaLabel="إضافة عملة سريعة للصنف"
            onQuickCreate={onQuickCreateCurrency ? () => onQuickCreateCurrency((code) => setCurrencyCode(code)) : undefined}
            testId="qc-item-currency-add"
          >
            <select
              aria-label="عملة الصنف الافتراضية"
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value)}
            >
              {currencyCodes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </QuickCreateField>
        </label>
        <details className="reference-field">
          <summary>وحدة تعبئة ثانية وحد التنبيه (اختياري)</summary>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginTop: "8px" }}>
            <label className="reference-field">
              <span>الوحدة ٢</span>
              <KeyboardInput
                aria-label="الوحدة 2 للصنف"
                value={unit2}
                onChange={(e) => setUnit2(e.target.value)}
                placeholder="شدة / كرتون"
              />
            </label>
            <label className="reference-field">
              <span>المعامل</span>
              <KeyboardInput
                aria-label="معامل تحويل الوحدة 2"
                inputMode="decimal"
                value={count2}
                onChange={(e) => setCount2(e.target.value)}
                placeholder="12"
              />
            </label>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginTop: "6px" }}>
            <label className="reference-field">
              <span>سعر البيع ٢</span>
              <KeyboardInput
                aria-label="سعر بيع الوحدة 2"
                inputMode="decimal"
                value={sprice2}
                onChange={(e) => setSprice2(e.target.value)}
                placeholder="0"
              />
            </label>
            <label className="reference-field">
              <span>حد التنبيه</span>
              <KeyboardInput
                aria-label="حد التنبيه للمخزون"
                inputMode="decimal"
                value={minThreshold}
                onChange={(e) => setMinThreshold(e.target.value)}
                placeholder="0"
              />
            </label>
          </div>
        </details>
      </fieldset>
      {error ? (
        <p className="reference-error" role="alert">
          {error}
        </p>
      ) : null}
    </ReferenceManagerDialog>
  );
}
