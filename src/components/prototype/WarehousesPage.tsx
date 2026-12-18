import { inventoryReportScreen, navigateInventorySection } from "../../Prototype";
import { matchesArabicSearch, maxNumericField } from "../../accounting";
import { DeleteRecordDialog } from "../../components/DeleteRecordDialog";
import { UnifiedSearchFilterBar } from "../../components/UnifiedSearchFilterBar";
import { InventorySectionNav } from "../../components/inventory/InventorySectionNav";
import { deleteWarehouse, saveWarehouse } from "../../firebase";
import { type FlowControls, KeyboardInput, MobileScroll, useKeyboard, useScreenPortal } from "../../mobile";
import type { WarehouseRecord } from "../../types";
import { createInitialSearchState, onSearchBlur, onSearchClear, onSearchExit, onSearchFocus, onSearchQueryChange } from "../../utils/searchFocusState";
import { useWorkspace } from "./WorkspaceContext";
import { CubeIcon, Pencil1Icon, PlusIcon, ReaderIcon, TrashIcon } from "@radix-ui/react-icons";
import { type MutableRefObject, useMemo, useState } from "react";
import { createPortal } from "react-dom";

export function WarehousesPage({
  flow,
  searchControl,
}: {
  flow: FlowControls;
  searchControl: MutableRefObject<(() => void) | null>;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [editing, setEditing] = useState<WarehouseRecord | "new" | null>(null);
  const keyboard = useKeyboard();
  const [deleting,setDeleting]=useState<WarehouseRecord|null>(null);
  const [searchOpen, setSearchOpen] = useState(true);
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const search = searchState.query;
  searchControl.current = () => {
    keyboard.hide();
    setSearchOpen((value) => {
      if (value) setSearchState(onSearchExit());
      return !value;
    });
  };
  const open = (warehouse: WarehouseRecord | "new") => {
    keyboard.hide();
    setEditing(warehouse);
  };
  const close = () => {
    keyboard.hide();
    setEditing(null);
  };
  const filteredWarehouses = useMemo(
    () => ctx.warehouses.filter((warehouse) => matchesArabicSearch(`${warehouse.name} ${warehouse.codeNumber}`, search)),
    [ctx.warehouses, search],
  );

  return (
    <div className="nasqo-pinned-layout warehouse-layout" dir="rtl">
      <InventorySectionNav active="warehouses" onNavigate={(target) => navigateInventorySection(flow, target)} />
      {searchOpen ? (
        <UnifiedSearchFilterBar
          testId="warehouses-search-bar"
          inputTestId="warehouse-search-input"
          ariaLabel="اسم المخزن للبحث"
          placeholder="ابحث عن المخزن بالاسم أو الرقم..."
          query={search}
          matchedCount={filteredWarehouses.length}
          totalCount={ctx.warehouses.length}
          unitLabel="مخزن"
          isFocused={searchState.isFocused}
          onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
          onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
          onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
          onClear={() => setSearchState((prev) => onSearchClear(prev))}
          onExitSearch={() => setSearchState(onSearchExit())}
        />
      ) : null}
      <MobileScroll className="nasqo-flex-scroll warehouse-scroll">
        <main className="warehouse-page page-with-footer" data-testid="warehouses-screen">
          {filteredWarehouses.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty" style={{ textAlign: "center", padding: "24px 16px 10px" }}>
                {search.trim()
                  ? `لا توجد مخازن مطابقة لـ «${search.trim()}».`
                  : "لا توجد مخازن مضافة بعد — اضغط زر (+) لإضافة مخزن جديد."}
              </p>
              {search.trim() ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => setSearchState(onSearchExit())}
                >
                  مسح البحث
                </button>
              ) : null}
            </div>
          ) : null}
          {filteredWarehouses.map((warehouse) => (
            <article className="warehouse-card" key={warehouse.id}>
              <button
                className="warehouse-icon"
                aria-label={`فتح ${warehouse.name}`}
                onClick={() => flow.push(inventoryReportScreen(warehouse.id))}
              >
                <CubeIcon />
              </button>
              <strong>
                {warehouse.name}
                {warehouse.isDefault ? " (افتراضي)" : ""}
              </strong>
              <b>{warehouse.codeNumber}</b>
              <div className="warehouse-card-actions">
                <button aria-label={`حذف ${warehouse.name}`} onClick={()=>{keyboard.hide();setDeleting(warehouse);}}><TrashIcon/></button>
                <button aria-label={`تعديل ${warehouse.name}`} onClick={() => open(warehouse)}>
                  <Pencil1Icon />
                </button>
                <button
                  aria-label={`تقرير حركة ${warehouse.name}`}
                  onClick={() => flow.push(inventoryReportScreen(warehouse.id))}
                >
                  <ReaderIcon />
                </button>
              </div>
            </article>
          ))}
        </main>
      </MobileScroll>
      <button className="fab warehouse-fab" aria-label="إضافة مخزن" onClick={() => open("new")}>
        <PlusIcon />
      </button>
      {deleting&&<DeleteRecordDialog name={deleting.name} onDelete={()=>deleteWarehouse(ctx.uid,deleting.id)} onClose={()=>setDeleting(null)} onDeleted={()=>{setDeleting(null);ctx.showToast("تم حذف المخزن");}}/>}
      {editing !== null ? (
        <WarehouseModal
          key={editing === "new" ? "new" : editing.id}
          warehouse={editing === "new" ? undefined : editing}
          onClose={close}
          onSave={async (value) => {
            await saveWarehouse(
              ctx.uid,
              {
                ...value,
                codeNumber:
                  editing === "new"
                    ? maxNumericField(ctx.warehouses, (w) => w.codeNumber, 0) + 1
                    : editing.codeNumber,
              },
              ctx.warehouses,
              editing === "new" ? undefined : editing.id,
            );
            close();
            ctx.showToast("تم حفظ المخزن في قاعدة البيانات");
          }}
        />
      ) : null}
    </div>
  );
}

export function WarehouseModal({
  warehouse,
  onClose,
  onSave,
}: {
  warehouse?: WarehouseRecord;
  onClose: () => void;
  onSave: (value: { name: string; details: string; isDefault: boolean }) => Promise<void>;
}) {
  const { screenRef } = useScreenPortal();
  const [name, setName] = useState(warehouse?.name ?? "");
  const [details, setDetails] = useState(warehouse?.details ?? "");
  const [isDefault, setIsDefault] = useState(warehouse?.isDefault ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const target = screenRef.current?.querySelector(".nasqo-app");
  if (!target) return null;

  const submit = async () => {
    if (!name.trim()) {
      setError("أدخل اسم المخزن أولًا");
      return;
    }
    setSaving(true);
    try {
      await onSave({ name: name.trim(), details, isDefault });
    } catch(e) {
      setError(e instanceof Error?e.message:"تعذر حفظ المخزن. بقيت المدخلات لإعادة المحاولة.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="center-modal-layer" data-testid="warehouse-modal">
      <button className="center-modal-backdrop" aria-label="إغلاق المخزن" onClick={onClose} />
      <section className="warehouse-modal" role="dialog" aria-modal="true" aria-labelledby="warehouse-title">
        <h2 id="warehouse-title">{warehouse ? "تعديل المخزن" : "مخزن جديد"}</h2>
        <KeyboardInput
          aria-label="اسم المخزن"
          placeholder="أدخل الاسم"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          aria-invalid={!!error}
        />
        <KeyboardInput
          aria-label="تفاصيل المخزن"
          placeholder="تفاصيل"
          value={details}
          onChange={(event) => setDetails(event.target.value)}
        />
        <label className="warehouse-default">
          <span>اعتماد هذا المخزن كافتراضي</span>
          <input
            className="nasqo-switch"
            type="checkbox"
            role="switch"
            checked={isDefault}
            onChange={(event) => setIsDefault(event.target.checked)}
          />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-modal-actions">
          <button className="cancel" onClick={onClose}>
            إلغاء
          </button>
          <button className="save" disabled={saving} onClick={submit}>
            {saving ? "جارٍ الحفظ..." : "حفظ"}
          </button>
        </div>
      </section>
    </div>,
    target,
  );
}
