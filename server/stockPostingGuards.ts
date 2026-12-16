import type { DatabaseSync } from 'node:sqlite';
import { legacyWorkspacePrefix } from './legacyImportGuards.ts';
import { SqliteValidationError, writeAudit } from './sqliteDb.ts';

/** Called inside the document transaction, including draft posting/reversals.
 * A location is an accounting identity, not a warehouse label supplied by UI.
 */
export function requireStockPostingLocations(db: DatabaseSync, workspace: string, entryId: string, firstPurchase: boolean) {
  const lines = db.prepare(`
    SELECT il.inventory_item_id AS item_id, il.warehouse_id AS line_warehouse,
           le.warehouse_id AS document_warehouse, le.kind, le.direction, le.source_origin, le.reversed_entry_id, ii.warehouse_id AS item_warehouse,
           ii.id AS found_item, ii.name, ii.quantity, ii.avg_cost, ii.quantity_unverified,
           ii.legacy_ref, ii.legacy_id, ii.valuation_minor, ii.bstate, il.unit_num, ii.unit2, ii.unit3, ii.count2, ii.count3
    FROM invoice_lines il
    JOIN ledger_entries le ON le.id=il.entry_id AND le.workspace_id=il.workspace_id
    LEFT JOIN inventory_items ii ON ii.id=il.inventory_item_id AND ii.workspace_id=il.workspace_id
    WHERE il.workspace_id=? AND il.entry_id=? AND il.line_kind='item'
  `).all(workspace, entryId) as Array<Record<string, any>>;
  const bind = new Map<string, string>();
  const purchases = new Map<string, number>();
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
    if (line.item_warehouse === warehouse) {
      if (firstPurchase && line.quantity_unverified === 1 && line.quantity === 0 && line.valuation_minor == null &&
          line.kind === 'invoice' && line.direction === 'credit' && line.source_origin === 'native' &&
          !line.reversed_entry_id && line.legacy_id > 0 && line.legacy_ref) {
        purchases.set(line.item_id, line.avg_cost);
      }
      continue;
    }
    if (line.item_warehouse || !firstPurchase || line.quantity !== 0 || line.avg_cost !== 0 || line.quantity_unverified || line.legacy_ref) {
      throw new SqliteValidationError(`الصنف «${line.name}» لا يخص مخزن الفاتورة؛ اختر رصيده من المخزن المحدد.`);
    }
    const hasHistory = db.prepare(`SELECT 1 FROM invoice_lines il JOIN ledger_entries le ON le.id=il.entry_id
      WHERE il.workspace_id=? AND il.inventory_item_id=? AND il.entry_id<>? AND le.posting_status<>'draft' LIMIT 1`).get(workspace, line.item_id, entryId) ||
      db.prepare('SELECT 1 FROM stock_transfer_lines WHERE workspace_id=? AND inventory_item_id=? LIMIT 1').get(workspace, line.item_id) ||
      db.prepare('SELECT 1 FROM archived_document_lines WHERE workspace_id=? AND inventory_item_id=? LIMIT 1').get(workspace, line.item_id);
    if (hasHistory || bind.has(line.item_id) && bind.get(line.item_id) !== warehouse) {
      throw new SqliteValidationError('لا يمكن إعادة ربط صنف له تاريخ مخزني بمخزن آخر.');
    }
    bind.set(line.item_id, warehouse);
  }
  for (const [id, warehouse] of bind) db.prepare('UPDATE inventory_items SET warehouse_id=? WHERE workspace_id=? AND id=?').run(warehouse, workspace, id);

  // Imported catalogues have no counted opening. Only a new receipt may start
  // a separate live balance. Never turn an invoice net or catalogue cost into
  // physical opening stock. The parent transaction rolls back any failed post.
  const scopedPrefix = purchases.size ? legacyWorkspacePrefix(workspace) : "";
  for (const [itemId, referenceCost] of purchases) {
    const initialized = db.prepare(`UPDATE inventory_items AS i
      SET legacy_stock_pending=1, quantity_unverified=0, avg_cost=0,
          catalog_reference_cost=COALESCE(catalog_reference_cost,avg_cost)
      WHERE workspace_id=? AND id=? AND legacy_stock_pending IS NULL
        AND 1=(SELECT COUNT(*) FROM legacy_imports m WHERE m.workspace_id=i.workspace_id
          AND m.source_format IN ('legacy_sqlite_file','smartpro_mariadb_sql')
          AND length(m.source_sha256)=64 AND m.source_sha256 NOT GLOB '*[^a-f0-9]*'
          AND i.legacy_ref=substr(m.source_sha256,1,12)||':products:'||i.legacy_id
          AND (i.id IN ('sp_inv_'||i.legacy_id,'lg'||substr(m.source_sha256,1,10)||'_inv_'||i.legacy_id)
            OR (m.source_format='smartpro_mariadb_sql' AND m.id='imp_'||substr(m.source_sha256,1,12)
              AND i.id='sp_'||substr(m.source_sha256,1,10)||'_inv_'||i.legacy_id)
            OR (m.id='imp_'||?||m.source_sha256 AND i.id=substr(m.id,5)||'_inv_'||i.legacy_id)))
        AND NOT EXISTS (SELECT 1 FROM invoice_lines l JOIN ledger_entries e
          ON e.workspace_id=l.workspace_id AND e.id=l.entry_id
          WHERE l.workspace_id=i.workspace_id AND l.inventory_item_id=i.id AND l.entry_id<>?
          AND e.source_origin='native' AND e.posting_status<>'draft')`).run(workspace, itemId, scopedPrefix, entryId);
    if (initialized.changes === 1) {
      writeAudit(db, workspace, workspace, 'inventory_items', itemId, 'first_live_purchase',
        { entryId, referenceCost, historicalStockPending: true });
    }
  }
}
