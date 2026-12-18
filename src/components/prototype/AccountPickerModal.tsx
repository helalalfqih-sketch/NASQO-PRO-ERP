import { itemsScreen } from "../../Prototype";
import { matchesArabicSearch, normalizeArabicSearch, rankAccountSearchMatches } from "../../accounting";
import { KeyboardInput, useKeyboard } from "../../mobile";
import type { AccountRecord } from "../../types";
import { triggerHaptic } from "../../utils/haptics";
import { useWorkspace } from "./WorkspaceContext";
import { ChevronDownIcon, Cross2Icon, PlusIcon } from "@radix-ui/react-icons";
import { useEffect, useRef, useState } from "react";

export function AccountPickerModal({
  open,
  title = "كشف حساب",
  onClose,
  onAddAccount,
  onConfirm,
}: {
  open: boolean;
  title?: string;
  onClose: () => void;
  onAddAccount: () => void;
  onConfirm: (account: AccountRecord) => void;
}) {
  const ctx = useWorkspace();
  const isHybridUi = import.meta.env.VITE_NASQO_HYBRID === "1";
  const [selectedId, setSelectedId] = useState(ctx.accounts[0]?.id ?? "");
  const [optionsOpen, setOptionsOpen] = useState(isHybridUi);
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const keyboard = useKeyboard();
  useEffect(() => {
    if (!open || !isHybridUi) return;
    setOptionsOpen(true);
    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, isHybridUi]);
  const close = () => {
    keyboard.hide();
    setOptionsOpen(false);
    setSearch("");
    onClose();
  };
  if (!open) return null;
  const selected = ctx.accounts.find((a) => a.id === selectedId) ?? ctx.accounts[0];
  const filteredAccounts = rankAccountSearchMatches(ctx.accounts, search);
  const normalizedItemQ = isHybridUi && title === "البحث السريع" ? normalizeArabicSearch(search) : "";
  const matchedCatalogItems = normalizedItemQ
    ? ctx.inventory
        .filter((i) => matchesArabicSearch(`${i.name} ${i.sku ?? ""} ${i.classification ?? ""}`, normalizedItemQ))
        .slice(0, 12)
    : [];

  return (
    <div className="center-modal-layer" data-testid="account-picker-modal">
      <button className="center-modal-backdrop" onClick={close} aria-label="إغلاق اختيار الحساب" />
      <section className="account-picker-modal" role="dialog" aria-modal="true" aria-labelledby="account-picker-title">
        <h2 id="account-picker-title">{title}</h2>
        <div className="account-picker-search-wrap">
          <label className="account-picker-search reference-search" htmlFor="account-picker-search">
            <span>{isHybridUi && title === "البحث السريع" ? "ابحث في الحسابات والأصناف" : "ابحث عن الاسم هنا"}</span>
            <KeyboardInput
              ref={searchInputRef}
              id="account-picker-search"
              aria-label="البحث عن الحساب"
              data-testid="account-picker-search-input"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setOptionsOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && filteredAccounts.length > 0) {
                  event.preventDefault();
                  keyboard.hide();
                  setSearch("");
                  setOptionsOpen(false);
                  if (isHybridUi) {
                    onConfirm(filteredAccounts[0]);
                  } else {
                    setSelectedId(filteredAccounts[0].id);
                  }
                }
              }}
            />
          </label>
          {search ? (
            <button
              type="button"
              className="account-picker-clear"
              aria-label="مسح بحث الحساب"
              onClick={() => setSearch("")}
            >
              <Cross2Icon />
            </button>
          ) : null}
        </div>
        <p>أو حدد الحساب من هنا</p>
        <div className="account-select-wrap">
          <div className="account-select-row">
            <button
              className="account-add"
              onClick={() => {
                keyboard.hide();
                setOptionsOpen(false);
                onAddAccount();
              }}
              aria-label="إضافة حساب"
            >
              <PlusIcon />
            </button>
            <button
              className="account-select"
              onClick={() => {
                keyboard.hide();
                setOptionsOpen((value) => !value);
              }}
              aria-label="اختيار حساب لكشف الحساب"
              aria-expanded={optionsOpen}
            >
              <span>{selected?.name || "لا توجد حسابات"}</span>
              <ChevronDownIcon />
            </button>
          </div>
          {optionsOpen ? (
            <div className="account-options" role="listbox" aria-label="الحسابات">
              {filteredAccounts.length ? (
                filteredAccounts.slice(0, 80).map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    role="option"
                    aria-selected={acc.id === selected?.id}
                    onClick={() => {
                      keyboard.hide();
                      setSearch("");
                      setOptionsOpen(false);
                      if (isHybridUi) {
                        onConfirm(acc);
                      } else {
                        setSelectedId(acc.id);
                      }
                    }}
                  >
                    <span>{acc.name}</span>
                    <small className="account-option-meta">
                      #{acc.codeNumber}
                      {acc.phone ? ` · ${acc.phone}` : ""}
                    </small>
                  </button>
                ))
              ) : matchedCatalogItems.length === 0 ? (
                <p className="account-search-empty" role="status">
                  لا توجد نتائج مطابقة لـ «{search.trim()}»
                </p>
              ) : null}
              {matchedCatalogItems.map((item) => (
                <button
                  key={`item:${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    keyboard.hide();
                    setSearch("");
                    setOptionsOpen(false);
                    onClose();
                    ctx.flowRef.current?.push(itemsScreen("edit", item.id));
                  }}
                >
                  <span>صنف: {item.name}</span>
                  <small className="account-option-meta">
                    {item.sku ? `باركود: ${item.sku}` : item.unit}
                  </small>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="account-picker-actions">
          <button className="cancel" onClick={close}>
            إلغاء
          </button>
          <button
            className="confirm"
            onClick={() => {
              if (!selected) {
                triggerHaptic("warning");
                ctx.showToast("لا توجد حسابات بعد — اضغط + لإضافة حساب جديد");
                return;
              }
              keyboard.hide();
              setOptionsOpen(false);
              setSearch("");
              onConfirm(selected);
            }}
          >
            موافق
          </button>
        </div>
      </section>
    </div>
  );
}
