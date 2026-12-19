import { type IconComponent, analyticsDashboardScreen, currencyScreen, dailyJournalScreen, inventoryReconciliationScreen, inventoryReportScreen, inventoryTransfersScreen, inventoryValuationScreen, itemsScreen, purchasesScreen, simpleEntryScreen, warehouseBalancesScreen, warehousesScreen } from "../../Prototype";
import { computeAccountGroupsSummary, formatSignedSmartBalance } from "../../accounting";
import { recordRecentAction } from "../../firebase";
import { hybridBridge } from "../../hybrid/bridge";
import type { HybridUiPreferences } from "../../hybrid/contracts";
import { useHybridPresentation } from "../../hybrid/presentationAdapter";
import { type FlowControls, MobileScroll, useKeyboard } from "../../mobile";
import { APP_ICON_URL } from "../../utils/appBrand";
import { ACTION_LABELS, type QuickAction } from "../../utils/businessSetup";
import { isAllCurrenciesMode, localReconciliationLabel } from "../../utils/currencyReporting";
import { DEFAULT_HOME_TILE_LAYOUT, type HomeTileId, type HomeTileLayout, type HomeTileTone, getVisibleOrderedHomeTiles, isDefaultHomeTileLayout, moveHomeTile, readHomeTileLayout, stepHomeTile, toggleHideHomeTile, togglePinHomeTile, toggleToneHomeTile, writeHomeTileLayout } from "../../utils/dashboardPrefs";
import { triggerHaptic } from "../../utils/haptics";
import { GaugeIcon, PeopleIcon, QrScanIcon, TagPriceIcon } from "./PrototypeIcons";
import { useWorkspace } from "./WorkspaceContext";
import { ActivityLogIcon, ArrowLeftIcon, ArrowRightIcon, BackpackIcon, BarChartIcon, CardStackIcon, CheckIcon, Cross2Icon, CubeIcon, DrawingPinFilledIcon, DrawingPinIcon, FilePlusIcon, FileTextIcon, LayersIcon, MixIcon, PaperPlaneIcon, PlusIcon, ReaderIcon, ReloadIcon, ResetIcon, SwitchIcon } from "@radix-ui/react-icons";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

export function WorkspaceToolsPage({ flow }: { flow: FlowControls }) {
  const keyboard = useKeyboard();
  const ctx = useWorkspace();
  const hybrid = useHybridPresentation();
  ctx.flowRef.current = flow;
  const defaultCurr = ctx.workspace?.defaultCurrency ?? "ريال";
  const [groupCurrencyMap, setGroupCurrencyMap] = useState<Record<number, string>>({});
  const [tileLayout, setTileLayout] = useState<HomeTileLayout>(() => readHomeTileLayout());
  const [tileEditMode, setTileEditMode] = useState(false);
  const [selectedTileId, setSelectedTileId] = useState<HomeTileId | null>(null);
  const [draggingTileId, setDraggingTileId] = useState<HomeTileId | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number; tileId: HomeTileId } | null>(null);
  const suppressNextClickRef = useRef(false);
  const didDragMoveRef = useRef(false);
  const lastSwapTargetRef = useRef<HomeTileId | null>(null);

  const tileLayoutRef = useRef<HomeTileLayout>(tileLayout);
  tileLayoutRef.current = tileLayout;

  const updateTileLayout = useCallback(
    (updater: (prev: HomeTileLayout) => HomeTileLayout) => {
      const next = updater(tileLayoutRef.current);
      tileLayoutRef.current = next;
      setTileLayout(next);
      writeHomeTileLayout(next);
      hybrid.syncUiPreferences({ homeTileLayout: next });
    },
    [hybrid],
  );

  useEffect(() => {
    if (!hybrid.isHybrid) return;
    const unsubPrefs = hybridBridge.onHostEvent<HybridUiPreferences>("uiPreferencesUpdated", (prefs) => {
      if (prefs?.homeTileLayout) {
        tileLayoutRef.current = prefs.homeTileLayout;
        writeHomeTileLayout(prefs.homeTileLayout);
        setTileLayout(prefs.homeTileLayout);
      }
    });
    const unsubCurr = hybridBridge.onHostEvent<{
      scope?: string;
      targetId?: string;
      currency?: string;
    }>("currencyChanged", (payload) => {
      if (!payload?.currency) return;
      if (payload.scope === "dashboard" && payload.targetId) {
        const numericId = Number(payload.targetId);
        if (Number.isFinite(numericId)) {
          setGroupCurrencyMap((prev) => ({ ...prev, [numericId]: payload.currency! }));
        }
      }
    });
    return () => {
      unsubPrefs();
      unsubCurr();
    };
  }, [hybrid.isHybrid]);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, [clearLongPressTimer]);

  useEffect(() => {
    if (!tileEditMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTileEditMode(false);
        setDraggingTileId(null);
        setSelectedTileId(null);
        writeHomeTileLayout(tileLayout);
        hybrid.syncUiPreferences({ homeTileLayout: tileLayout });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tileEditMode, tileLayout, hybrid]);

  const groupRows = useMemo(
    () =>
      computeAccountGroupsSummary(
        ctx.accountGroups,
        ctx.accounts,
        ctx.ledger,
        groupCurrencyMap,
        defaultCurr,
        { currencies: ctx.currencies, localCurrency: defaultCurr },
      ),
    [ctx.accountGroups, ctx.accounts, ctx.currencies, ctx.ledger, groupCurrencyMap, defaultCurr],
  );

  type HomeTileDef = {
    id: HomeTileId;
    label: string;
    icon: IconComponent;
    defaultTone: HomeTileTone;
    defaultGroup: "ops-blue" | "ops-amber" | "admin-blue" | "admin-amber";
    testId?: string;
    action: () => void;
  };

  const allTiles: HomeTileDef[] = [
    { id: "new-voucher", label: "سند جديد", icon: FilePlusIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openTransaction(); } },
    { id: "new-transfer", label: "حوالة جديدة", icon: PaperPlaneIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openTransferModal(); } },
    { id: "new-invoice", label: "فاتورة جديدة", icon: FileTextIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openInvoice(); } },
    { id: "new-return", label: "مردود جديد", icon: ReloadIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "return"); } },
    { id: "simple-entry", label: "قيد بسيط", icon: MixIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); flow.push(simpleEntryScreen()); } },
    { id: "quote", label: "عرض سعر", icon: ReaderIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "quote"); } },
    { id: "currency-exchange", label: "صرف عملات", icon: SwitchIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); flow.push(currencyScreen()); } },
    { id: "new-order", label: "طلبية جديدة", icon: BackpackIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "order"); } },
    { id: "daily-journal", label: "الحركة اليومية", icon: ActivityLogIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); flow.push(dailyJournalScreen()); } },
    { id: "cashboxes", label: "صناديق النقدية", icon: CardStackIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); ctx.openCashboxesReport(); } },
    { id: "statement", label: "كشف حساب", icon: ReaderIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); ctx.openAccountPicker(); } },
    { id: "currencies", label: "العملات", icon: CardStackIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openCurrenciesManager(); } },
    { id: "account-groups", label: "دليل الحسابات", icon: LayersIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openAccountGroups(); } },
    { id: "accounts", label: "الحسابات", icon: PeopleIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openChartOfAccounts(); } },
    { id: "warehouses", label: "المخازن", icon: CubeIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); flow.push(warehousesScreen()); } },
    { id: "sales-dashboard", label: "لوحة المبيعات", icon: BarChartIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); flow.push(analyticsDashboardScreen()); } },
    { id: "trial-balance", label: "ميزان المراجعة", icon: GaugeIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-trial-balance-btn", action: () => { triggerHaptic("light"); ctx.openTrialBalance(); } },
    { id: "items", label: "ملف الأصناف", icon: TagPriceIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-items-btn", action: () => { triggerHaptic("light"); flow.push(itemsScreen()); } },
    { id: "stock-movement", label: "حركة المخزون", icon: ActivityLogIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-stock-movement-btn", action: () => { triggerHaptic("light"); flow.push(inventoryReportScreen()); } },
  ];

  const tileById = useMemo(() => {
    const map = new Map<HomeTileId, HomeTileDef>();
    for (const item of allTiles) map.set(item.id, item);
    return map;
  }, [allTiles]);

  const { pinnedIds, unpinnedIds } = useMemo(
    () => getVisibleOrderedHomeTiles(tileLayout),
    [tileLayout],
  );
  const pinnedSet = useMemo(() => new Set(tileLayout.pinned), [tileLayout.pinned]);
  const isCustomLayout = tileEditMode || !isDefaultHomeTileLayout(tileLayout);
  const selectedTile = selectedTileId ? tileById.get(selectedTileId) ?? null : null;

  const handleTilePointerDown = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-tile-corner-action="true"]')) return;

    pointerStartRef.current = { x: e.clientX, y: e.clientY, tileId };
    didDragMoveRef.current = false;
    lastSwapTargetRef.current = null;

    if (tileEditMode) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events without capture support
      }
      return;
    }

    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      suppressNextClickRef.current = true;
      triggerHaptic("pin");
      setTileEditMode(true);
      setSelectedTileId(tileId);
      ctx.showToast("وضع تحرير البطائق — اسحب للترتيب أو ثبّت المفضلة ثم اضغط تثبيت");
    }, 450);
  };

  const handleTilePointerMove = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.tileId !== tileId) return;
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);

    if (!tileEditMode) {
      if (dist > 10) {
        clearLongPressTimer();
        pointerStartRef.current = null;
      }
      return;
    }

    if (dist > 8) {
      didDragMoveRef.current = true;
      if (draggingTileId !== tileId) {
        setDraggingTileId(tileId);
        setSelectedTileId(tileId);
      }
      if (typeof document.elementsFromPoint === "function") {
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        for (const el of els) {
          const tileEl = (el as HTMLElement).closest?.("[data-home-tile-id]") as HTMLElement | null;
          const overId = tileEl?.dataset.homeTileId as HomeTileId | undefined;
          if (overId && overId !== tileId) {
            if (lastSwapTargetRef.current !== overId) {
              lastSwapTargetRef.current = overId;
              triggerHaptic("light");
              updateTileLayout((prev) => moveHomeTile(prev, tileId, overId));
            }
            break;
          }
        }
      }
    }
  };

  const handleTilePointerEnd = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    clearLongPressTimer();
    if (tileEditMode) {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (didDragMoveRef.current) {
        suppressNextClickRef.current = true;
      }
      if (draggingTileId === tileId) {
        setDraggingTileId(null);
      }
    }
    pointerStartRef.current = null;
    lastSwapTargetRef.current = null;
  };

  const finishTileEditMode = () => {
    clearLongPressTimer();
    writeHomeTileLayout(tileLayoutRef.current);
    hybrid.syncUiPreferences({ homeTileLayout: tileLayoutRef.current });
    setTileEditMode(false);
    setDraggingTileId(null);
    setSelectedTileId(null);
    triggerHaptic("success");
    ctx.showToast("تم تثبيت ترتيب البطائق بنجاح");
  };

  const resetTileLayoutToDefault = () => {
    triggerHaptic("light");
    updateTileLayout(() => DEFAULT_HOME_TILE_LAYOUT);
    setSelectedTileId(null);
    ctx.showToast("تمت استعادة الترتيب الافتراضي للبطائق");
  };

  const renderTileButton = (item: HomeTileDef) => {
    const effectiveTone = tileLayout.toneOverrides[item.id] ?? item.defaultTone;
    const isPinned = pinnedSet.has(item.id);
    const isSelected = tileEditMode && selectedTileId === item.id;
    const isDragging = tileEditMode && draggingTileId === item.id;
    const canHide = true;

    return (
      <button
        key={item.id}
        type="button"
        data-testid={item.testId ?? `home-tile-${item.id}`}
        data-home-tile-id={item.id}
        data-scroll-drag={tileEditMode ? "ignore" : undefined}
        className={`smart-tile ${effectiveTone}${tileEditMode ? " editing" : ""}${isSelected ? " selected" : ""}${isDragging ? " dragging" : ""}${isPinned ? " pinned" : ""}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => handleTilePointerDown(item.id, e)}
        onPointerMove={(e) => handleTilePointerMove(item.id, e)}
        onPointerUp={(e) => handleTilePointerEnd(item.id, e)}
        onPointerCancel={(e) => handleTilePointerEnd(item.id, e)}
        onPointerLeave={() => {
          if (!tileEditMode) clearLongPressTimer();
        }}
        onClick={(e) => {
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest('[data-tile-corner-action="true"]')) return;
          if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false;
            return;
          }
          if (tileEditMode) {
            triggerHaptic("light");
            setSelectedTileId(item.id);
            return;
          }
          item.action();
        }}
      >
        {tileEditMode ? (
          <>
            <span
              role="button"
              tabIndex={0}
              data-tile-corner-action="true"
              data-testid={`tile-pin-${item.id}`}
              className={`smart-tile-corner-btn pin${isPinned ? " active" : ""}`}
              aria-label={isPinned ? `إلغاء تثبيت ${item.label}` : `تثبيت ${item.label} بالأعلى`}
              onClick={(ev) => {
                ev.stopPropagation();
                triggerHaptic("light");
                setSelectedTileId(item.id);
                updateTileLayout((prev) => togglePinHomeTile(prev, item.id));
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  ev.stopPropagation();
                  updateTileLayout((prev) => togglePinHomeTile(prev, item.id));
                }
              }}
            >
              {isPinned ? <DrawingPinFilledIcon /> : <DrawingPinIcon />}
            </span>
            {canHide ? (
              <span
                role="button"
                tabIndex={0}
                data-tile-corner-action="true"
                data-testid={`tile-hide-${item.id}`}
                className="smart-tile-corner-btn hide"
                aria-label={`إخفاء ${item.label}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  triggerHaptic("light");
                  if (selectedTileId === item.id) setSelectedTileId(null);
                  updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                }}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    ev.stopPropagation();
                    updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                  }
                }}
              >
                <Cross2Icon />
              </span>
            ) : null}
          </>
        ) : isPinned ? (
          <span className="smart-tile-pin-mark" aria-label="بطاقة مثبّتة" title="مثبّتة">
            <DrawingPinFilledIcon />
          </span>
        ) : null}

        <span className="smart-tile-icon" aria-hidden="true">
          <item.icon />
        </span>
        <span className="smart-tile-label">{item.label}</span>
      </button>
    );
  };

  const launchUserAction = (action: QuickAction) => {
    keyboard.hide();
    void recordRecentAction(ctx.uid,action).catch(() => ctx.showToast("تعذر حفظ قائمة الإجراءات الأخيرة."));
    if(action === "sale" || action === "purchase") ctx.openInvoice(action === "sale" ? "sales" : "purchases");
    else if(action === "receipt" || action === "payment") ctx.openTransaction(undefined,undefined,action === "receipt" ? "credit" : "debit");
    else if(action === "journal") flow.push(simpleEntryScreen());
    else if(action === "inventory") flow.push(inventoryReportScreen());
    else if(action === "accounts") ctx.openChartOfAccounts();
    else ctx.openBackupModal();
  };
  const defaultOpsBlue = allTiles.filter((t) => t.defaultGroup === "ops-blue");
  const defaultOpsAmber = allTiles.filter((t) => t.defaultGroup === "ops-amber");
  const defaultAdminBlue = allTiles.filter((t) => t.defaultGroup === "admin-blue");
  const defaultAdminAmber = allTiles.filter((t) => t.defaultGroup === "admin-amber");
  const hiddenTiles = tileLayout.hidden
    .map((id) => tileById.get(id))
    .filter((t): t is HomeTileDef => Boolean(t));

  return (
    <>
      <MobileScroll className="app-screen dashboard-scroll smart-workbench-scroll">
        <main
          className={`dashboard-page page-with-footer smart-home-workbench${isCustomLayout ? " custom-tile-layout" : ""}${tileEditMode ? " is-editing-tiles" : ""}`}
          data-testid="workspace-tools-screen"
        >
          {ctx.workspace?.userPreferences && <section className="user-action-shortcuts" data-testid="user-action-shortcuts">
            <strong>المفضلة</strong>{ctx.workspace.userPreferences.favoriteActions.map(a=><button key={a} onClick={()=>launchUserAction(a)}>{ACTION_LABELS[a]}</button>)}
            {!!ctx.workspace.userPreferences.recentActions.length && <><strong>استخدمت مؤخرًا</strong>{ctx.workspace.userPreferences.recentActions.map(a=><button key={`recent-${a}`} onClick={()=>launchUserAction(a)}>{ACTION_LABELS[a]}</button>)}</>}
          </section>}
          <section className="user-action-shortcuts" data-testid="inventory-tools-strip" aria-label="وحدات الأصناف والمخازن">
            <strong>الأصناف والمخازن</strong>
            <button type="button" onClick={() => flow.push(itemsScreen())}>ملف الأصناف</button>
            <button type="button" onClick={() => flow.push(warehousesScreen())}>المخازن</button>
            <button type="button" onClick={() => flow.push(warehouseBalancesScreen())}>أرصدة المخزون</button>
            <button type="button" onClick={() => flow.push(inventoryReportScreen())}>حركة المخزون</button>
            <button type="button" onClick={() => flow.push(inventoryTransfersScreen())}>التحويلات المخزنية</button>
            <button type="button" onClick={() => flow.push(inventoryReconciliationScreen())}>الجرد والتسويات</button>
            <button type="button" onClick={() => flow.push(inventoryValuationScreen())}>تقييم المخزون</button>
          </section>
          <section className="user-action-shortcuts" data-testid="file-engine-tools-strip" aria-label="مركز الملفات والمشاركة والطباعة">
            <strong>الملفات والمشاركة</strong>
            <button type="button" data-testid="tools-open-file-center" onClick={() => ctx.openFileCenter("exports")}>مركز الملفات والمشاركة</button>
            <button type="button" onClick={() => ctx.openFileCenter("incoming")}>الملفات الواردة</button>
            <button type="button" onClick={() => ctx.openFileCenter("storage")}>وجهات التخزين وUSB</button>
          </section>
          {/* Right / Primary Quick Operations Column */}
          {!isCustomLayout ? (
            <aside className="smart-panel smart-panel-ops" aria-label="العمليات والتقارير">
              <div className="smart-btn-grid">
                {defaultOpsBlue.map((item) => renderTileButton(item))}
              </div>
              <div className="smart-btn-grid">
                {defaultOpsAmber.map((item) => renderTileButton(item))}
              </div>
            </aside>
          ) : (
            <aside className="smart-panel smart-panel-unified" aria-label="بطائق الواجهة الرئيسية">
              {pinnedIds.length > 0 ? (
                <div className="smart-pinned-section" data-testid="home-pinned-tiles">
                  <div className="smart-section-label">
                    <DrawingPinFilledIcon />
                    <span>البطائق المثبّتة</span>
                  </div>
                  <div className="smart-btn-grid">
                    {pinnedIds
                      .map((id) => tileById.get(id))
                      .filter((t): t is HomeTileDef => Boolean(t))
                      .map((item) => renderTileButton(item))}
                  </div>
                </div>
              ) : null}

              {unpinnedIds.length > 0 ? (
                <div className="smart-unpinned-section">
                  {pinnedIds.length > 0 ? (
                    <div className="smart-section-label muted">
                      <span>باقي البطائق</span>
                    </div>
                  ) : null}
                  <div className="smart-btn-grid">
                    {unpinnedIds
                      .map((id) => tileById.get(id))
                      .filter((t): t is HomeTileDef => Boolean(t))
                      .map((item) => renderTileButton(item))}
                  </div>
                </div>
              ) : null}

              {tileEditMode && hiddenTiles.length > 0 ? (
                <div className="smart-hidden-tray" data-testid="home-hidden-tiles-tray">
                  <div className="smart-section-label muted">
                    <span>بطائق مخفية — اضغط لإعادتها</span>
                  </div>
                  <div className="smart-hidden-chips">
                    {hiddenTiles.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="smart-hidden-chip"
                        data-testid={`tile-restore-${item.id}`}
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                        }}
                      >
                        <PlusIcon />
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </aside>
          )}

          {/* Center Live Account Groups Grid */}
          <section className="smart-center-stage" aria-label="مجموعات الحسابات والأرصدة">
            <header className="smart-brand-plaque" data-testid="home-brand-plaque">
              <span className="smart-brand-emblem" aria-hidden="true">
                {ctx.extendedSettings.logoDataUrl ? (
                  <img
                    src={ctx.extendedSettings.logoDataUrl}
                    alt=""
                    className="smart-brand-logo-img"
                    draggable={false}
                  />
                ) : (
                  <img
                    src={APP_ICON_URL}
                    alt=""
                    className="smart-brand-logo-img app-brand-icon-img"
                    draggable={false}
                  />
                )}
              </span>
              <div className="smart-brand-copy">
                <strong>
                  {!ctx.workspace?.companyName || ctx.workspace.companyName === "نسقو برو ERP"
                    ? "نسقو برو"
                    : ctx.workspace.companyName}
                </strong>
                <small>إدارة الحسابات والمبيعات والمخزون</small>
              </div>
              <button
                type="button"
                className="smart-brand-qr"
                onClick={ctx.openQrScanner}
                aria-label="مسح رمز QR"
                data-testid="home-qr-scanner-btn"
              >
                <QrScanIcon />
              </button>
            </header>

            {tileEditMode ? (
              <div className="smart-edit-bar" role="region" aria-label="أدوات تحرير وتثبيت البطائق" data-testid="home-tiles-edit-bar">
                <div className="smart-edit-bar-top">
                  <div className="smart-edit-bar-title">
                    <DrawingPinFilledIcon />
                    <div>
                      <strong>تحرير البطائق</strong>
                      <small>اسحب البطاقة لتغيير مكانها أو اضغط الدبوس للتثبيت</small>
                    </div>
                  </div>
                  <div className="smart-edit-bar-actions">
                    <button
                      type="button"
                      className="smart-edit-btn secondary"
                      data-testid="home-tiles-reset-btn"
                      onClick={resetTileLayoutToDefault}
                    >
                      <ResetIcon />
                      <span>افتراضي</span>
                    </button>
                    <button
                      type="button"
                      className="smart-edit-btn primary"
                      data-testid="home-tiles-save-btn"
                      onClick={finishTileEditMode}
                    >
                      <CheckIcon />
                      <span>تثبيت</span>
                    </button>
                  </div>
                </div>

                {selectedTile ? (
                  <div className="smart-edit-selected-strip" data-testid="home-tiles-selected-controls">
                    <span className="smart-edit-selected-name">{selectedTile.label}</span>
                    <div className="smart-edit-selected-btns">
                      <button
                        type="button"
                        className={pinnedSet.has(selectedTile.id) ? "active" : ""}
                        data-testid="selected-tile-pin-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => togglePinHomeTile(prev, selectedTile.id));
                        }}
                      >
                        {pinnedSet.has(selectedTile.id) ? <DrawingPinFilledIcon /> : <DrawingPinIcon />}
                        <span>{pinnedSet.has(selectedTile.id) ? "مثبّتة" : "تثبيت بالأعلى"}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="تقديم البطاقة"
                        data-testid="selected-tile-prev-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => stepHomeTile(prev, selectedTile.id, -1));
                        }}
                      >
                        <ArrowRightIcon />
                      </button>
                      <button
                        type="button"
                        aria-label="تأخير البطاقة"
                        data-testid="selected-tile-next-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => stepHomeTile(prev, selectedTile.id, 1));
                        }}
                      >
                        <ArrowLeftIcon />
                      </button>
                      <button
                        type="button"
                        data-testid="selected-tile-tone-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) =>
                            toggleToneHomeTile(prev, selectedTile.id, selectedTile.defaultTone),
                          );
                        }}
                      >
                        <span>تبديل اللون</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {ctx.syncError || groupRows.length > 0 || ctx.accounts.length > 0 ? (
              <div className="smart-groups-table-wrap" data-testid="account-groups-table">
                {ctx.syncError ? (
                  <div className="workspace-sync-error" role="alert" data-testid="workspace-sync-error">
                    <strong>تعذر تحميل البيانات</strong>
                    <p>{ctx.syncError}</p>
                    <button
                      type="button"
                      className="smart-tile blue"
                      data-testid="workspace-retry-sync-btn"
                      disabled={ctx.retryingSync}
                      onClick={() => void ctx.retrySync()}
                    >
                      {ctx.retryingSync ? "جارٍ إعادة المحاولة..." : "إعادة المحاولة"}
                    </button>
                  </div>
                ) : (
                  <table className="smart-groups-table">
                    <thead>
                      <tr>
                        <th scope="col">الرقم</th>
                        <th scope="col">الاسم</th>
                        <th scope="col">الرصيد</th>
                        <th scope="col">العملة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupRows.map((row) => {
                        const isNeg = row.netDebitMinusCredit < -0.005;
                        const isPos = row.netDebitMinusCredit > 0.005;
                        const isPurchases = row.legacyId === 2 || row.category === "purchases";
                        return (
                          <tr
                            key={row.id}
                            data-testid={`group-row-${row.legacyId}`}
                            className={isPurchases ? "metric-card-purchases" : undefined}
                          >
                            <td className="smart-col-num">
                              <bdi>{row.legacyId}</bdi>
                            </td>
                            <td className="smart-col-name">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic("light");
                                  flow.push(purchasesScreen(row.category, row.id, row.name));
                                }}
                              >
                                <span>{row.name}</span>
                                <small>{row.accountCount} حساب</small>
                              </button>
                            </td>
                            <td className={`smart-col-bal ${isNeg ? "neg" : isPos ? "pos" : "zero"}`}>
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic("light");
                                  flow.push(purchasesScreen(row.category, row.id, row.name));
                                }}
                              >
                                {isAllCurrenciesMode(row.currency) && row.currencyBreakdown && row.currencyBreakdown.length > 1 ? (
                                  <small style={{ display: "grid", gap: 2 }}>
                                    {row.currencyBreakdown.map((b) => (
                                      <bdi key={b.currency}>{formatSignedSmartBalance(b.netDebitMinusCredit)} {b.currency}</bdi>
                                    ))}
                                  </small>
                                ) : (
                                  <strong>
                                    <bdi>{formatSignedSmartBalance(row.netDebitMinusCredit)}</bdi>
                                  </strong>
                                )}
                              </button>
                            </td>
                            <td className="smart-col-curr">
                              <select
                                aria-label={`عملة ${row.name}`}
                                data-testid={`group-currency-select-${row.legacyId}`}
                                value={row.currency}
                                onChange={(e) => {
                                  const nextCurrency = e.target.value;
                                  setGroupCurrencyMap((prev) => ({
                                    ...prev,
                                    [row.id]: nextCurrency,
                                  }));
                                  hybrid.notifyCurrencyChanged("dashboard", nextCurrency, String(row.id));
                                }}
                              >
                                {ctx.currencyCodes.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                                <option value="الكل">الكل (بدون مصارفة)</option>
                                <option value={localReconciliationLabel(defaultCurr)}>{localReconciliationLabel(defaultCurr)}</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            ) : null}
          </section>

          {/* Left Administration & Analytics Column */}
          {!isCustomLayout ? (
            <aside className="smart-panel smart-panel-admin" aria-label="الإدارة والتقارير">
              <div className="smart-btn-grid">
                {defaultAdminBlue.map((item) => renderTileButton(item))}
              </div>
              <div className="smart-btn-grid">
                {defaultAdminAmber.map((item) => renderTileButton(item))}
              </div>
            </aside>
          ) : null}
        </main>
      </MobileScroll>
    </>
  );
}
