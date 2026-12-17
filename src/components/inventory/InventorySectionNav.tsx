export type InventorySectionId =
  | "items"
  | "warehouses"
  | "warehouse-balances"
  | "inventory-report"
  | "inventory-transfers"
  | "inventory-reconciliation"
  | "inventory-valuation";

const INVENTORY_SECTIONS: ReadonlyArray<{
  id: InventorySectionId;
  label: string;
  testId: string;
}> = [
  { id: "items", label: "ملف الأصناف", testId: "inv-nav-items" },
  { id: "warehouses", label: "المخازن", testId: "inv-nav-warehouses" },
  { id: "warehouse-balances", label: "أرصدة المخزون", testId: "inv-nav-balances" },
  { id: "inventory-report", label: "حركة المخزون", testId: "inv-nav-movements" },
  { id: "inventory-transfers", label: "التحويلات المخزنية", testId: "inv-nav-transfers" },
  { id: "inventory-reconciliation", label: "الجرد والتسويات", testId: "inv-nav-reconciliation" },
  { id: "inventory-valuation", label: "تقييم المخزون", testId: "inv-nav-valuation" },
];

export function InventorySectionNav({
  active,
  onNavigate,
}: {
  active: InventorySectionId;
  onNavigate: (target: InventorySectionId) => void;
}) {
  return (
    <nav
      className="nasqo-inv-section-nav"
      data-testid="inventory-section-nav"
      aria-label="أقسام الأصناف والمخزون"
      dir="rtl"
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "6px",
        padding: "8px 10px",
        borderBottom: "1px solid var(--nasqo-line, #e2e8f0)",
        background: "var(--nasqo-surface, #fff)",
      }}
    >
      {INVENTORY_SECTIONS.map((sec) => {
        const isActive = sec.id === active;
        return (
          <button
            key={sec.id}
            type="button"
            data-testid={sec.testId}
            aria-current={isActive ? "page" : undefined}
            onClick={() => {
              if (!isActive) onNavigate(sec.id);
            }}
            style={{
              padding: "6px 11px",
              borderRadius: "8px",
              fontSize: "12px",
              fontWeight: isActive ? 700 : 500,
              border: isActive ? "1px solid #0f766e" : "1px solid var(--nasqo-line, #cbd5e1)",
              background: isActive ? "#0f766e" : "transparent",
              color: isActive ? "#ffffff" : "inherit",
              cursor: isActive ? "default" : "pointer",
            }}
          >
            {sec.label}
          </button>
        );
      })}
    </nav>
  );
}
