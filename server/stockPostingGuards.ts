import type { DatabaseSync } from 'node:sqlite';
import { resolveOrCreateWarehouseItemRow, SqliteValidationError, writeAudit } from './sqliteDb.ts';

/** Called inside the document transaction, including draft posting/reversals.
 * A location is an accounting identity, not a warehouse label supplied by UI.
 */
export function requireStockPostingLocations(db: DatabaseSync, workspace: string, entryId: string, firstPurchase: boolean) {
  const lines = db.prepare(`
    SELECT il.id AS line_id, il.inventory_item_id AS item_id, il.warehouse_id AS line_warehouse,
           le.warehouse_id AS document_warehouse, le.kind, le.direction, le.source_origin, le.reversed_entry_id, ii.warehouse_id AS item_warehouse,
           ii.id AS found_item, ii.name, ii.quantity, ii.avg_cost, ii.quantity_unverified,
           ii.legacy_ref, ii.legacy_id, ii.valuation_minor, ii.bstate, il.unit_num, ii.unit2, ii.unit3, ii.count2, ii.count3
    FROM invoice_lines il
    JOIN ledger_entries le ON le.id=il.entry_id AND le.workspace_id=il.workspace_id
    LEFT JOIN inventory_items ii ON ii.id=il.inventory_item_id AND ii.workspace_id=il.workspace_id
    WHERE il.workspace_id=? AND il.entry_id=? AND il.line_kind='item'
  `).all(workspace, entryId) as Array<Record<string, any>>;
  const purchases = new Map<string, number>();
  const remapLine = db.prepare('UPDATE invoice_lines SET inventory_item_id=? WHERE workspace_id=? AND entry_id=? AND id=?');
  for (const line of lines) {
    if (!line.found_item) throw new SqliteValidationError('الصنف المرتبط ببند الفاتورة غير موجود في مساحة العمل.');
    if (line.bstate !== 1 && line.kind !== 'return' && !line.reversed_entry_id) throw new SqliteValidationError(`الصنف «${line.name}» غير نشط؛ اختر صنفًا نشطًا.`);
    const warehouse = String(line.line_warehouse || line.document_warehouse || '');
    if (!warehouse || !db.prepare('SELECT 1 FROM warehouses WHERE workspace_id=? AND id=?').get(workspace, warehouse)) {
      throw new SqliteValidationError('اختر مخزنًا موجودًا لترحيل بنود الأصناف.');
    }
    if (line.document_warehouse && line.document_warehouse !== warehouse) {
      throw new SqliteValidationError('مخزن البند لا يطابق مخزن الفاتورة؛ أعد اختيار الصنف من المخزن المحدد.');
    }
    const unit = Number(line.unit_num ?? 1);
    if (unit > 1 && (!String(line.unit2 || '').trim() || !Number.isSafeInteger(line.count2) || line.count2 <= 0) ||
        unit === 3 && (!String(line.unit3 || '').trim() || !Number.isSafeInteger(line.count3) || line.count3 <= 0)) {
      throw new SqliteValidationError(`وحدة الصنف «${line.name}» غير معرّفة؛ اختر وحدة معرفة في بطاقته.`);
    }
    let resolvedItemId = String(line.item_id);
    if (line.item_warehouse !== warehouse) {
      const canCreateLocation =
        firstPurchase &&
        line.kind === 'invoice' &&
        line.direction === 'credit' &&
        !line.reversed_entry_id;
      const resolved = resolveOrCreateWarehouseItemRow(db, workspace, resolvedItemId, warehouse, {
        createIfMissing: canCreateLocation,
        excludeEntryId: entryId,
      });
      if (!resolved) {
        throw new SqliteValidationError(`الصنف «${line.name}» لا يخص مخزن الفاتورة؛ اختر رصيده من المخزن المحدد.`);
      }
      if (resolved !== resolvedItemId) {
        remapLine.run(resolved, workspace, entryId, line.line_id);
        resolvedItemId = resolved;
      }
    }
    const resolvedRow = db.prepare(
      'SELECT id, avg_cost, quantity, quantity_unverified, valuation_minor, legacy_id, legacy_ref FROM inventory_items WHERE workspace_id=? AND id=?'
    ).get(workspace, resolvedItemId) as Record<string, any> | undefined;
    if (resolvedRow && firstPurchase && resolvedRow.quantity_unverified === 1 && resolvedRow.quantity === 0 &&
        resolvedRow.valuation_minor == null && line.kind === 'invoice' && line.direction === 'credit' &&
        line.source_origin === 'native' && !line.reversed_entry_id && Number(resolvedRow.legacy_id ?? 0) > 0 && resolvedRow.legacy_ref) {
      purchases.set(resolvedItemId, Number(resolvedRow.avg_cost ?? 0));
    }
  }

  // Imported catalogues have no counted opening. Only a new receipt may start
  // a separate live balance. Never turn an invoice net or catalogue cost into
  // physical opening stock. The parent transaction rolls back any failed post.
  for (const [itemId, referenceCost] of purchases) {
    const initialized = db.prepare(`UPDATE inventory_items AS i
      SET legacy_stock_pending=1, quantity_unverified=0, avg_cost=0,
          catalog_reference_cost=COALESCE(catalog_reference_cost,avg_cost)
      WHERE workspace_id=? AND id=? AND legacy_stock_pending IS NULL
        AND 1=(SELECT COUNT(*) FROM legacy_imports m WHERE m.workspace_id=i.workspace_id
          AND m.source_format IN ('legacy_sqlite_file','smartpro_mariadb_sql')
          AND length(m.source_sha256)=64 AND m.source_sha256 NOT GLOB '*[^a-f0-9]*'
          AND i.legacy_ref=substr(m.source_sha256,1,12)||':products:'||i.legacy_id
          AND i.id IN ('sp_inv_'||i.legacy_id,'lg'||substr(m.source_sha256,1,10)||'_inv_'||i.legacy_id))
        AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN ledger_entries e
          ON e.workspace_id=l.workspace_id AND e.id=l.entry_id
          WHERE l.workspace_id=i.workspace_id AND l.inventory_item_id=i.id AND l.entry_id<>?
          AND e.source_origin='native' AND e.posting_status<>'draft')`).run(workspace, itemId, entryId);
    if (initialized.changes === 1) {
      writeAudit(db, workspace, workspace, 'inventory_items', itemId, 'first_live_purchase',
        { entryId, referenceCost, historicalStockPending: true });
    }
  }
}
