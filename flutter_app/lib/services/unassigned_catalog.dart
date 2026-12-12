import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'stock_quantity_approval_state.dart';

/// A zero-stock catalog card has no warehouse until an explicit first purchase.
/// The marker is native-owned; empty/missing legacy warehouse references alone
/// must never turn historical stock into a verified local card.
class UnassignedCatalog {
  static void checkBalance(Map<String, Object?> row) {
    if (row['warehouseId'] == '' && (row['quantity'] != 0 || row['avgCost'] != 0)) {
      throw StateError('Invalid unassigned catalog card');
    }
  }

  // The same checks apply on first purchase, upgrade and restore. Keyset
  // pagination bounds memory and avoids a bridge round trip per relation.
  static const _cards = '''
    SELECT i.rowid AS seq, i.id, i.quantity, i.avgCost, i.warehouseId,
      u.settings_json,
      (EXISTS (SELECT 1 FROM invoice_lines WHERE item_id=i.id)
       OR EXISTS (SELECT 1 FROM stock_movements WHERE item_id=i.id)
       OR EXISTS (SELECT 1 FROM stock_posting_lines WHERE item_id=i.id)
       OR EXISTS (SELECT 1 FROM legacy_unverified_stock WHERE item_id=i.id))
       AS stock_history,
      (EXISTS (SELECT 1 FROM legacy_operational_rows
               WHERE collection='inventory' AND record_id=i.id)
       OR EXISTS (SELECT 1 FROM legacy_stock_openings
                  WHERE item_id=i.id OR source_item_id=i.id)
       OR EXISTS (SELECT 1 FROM erp_state
                  WHERE stateKey='${StockQuantityApprovalState.prefix}'||i.id))
       AS imported_history
    FROM inventory_items i
    LEFT JOIN inventory_unit_settings u ON u.item_id=i.id
    WHERE i.warehouseId=''
  ''';

  static Map<String, dynamic> _validate(Map<String, Object?> row) {
    checkBalance(row);
    final raw = row['settings_json'];
    final units = raw is String ? jsonDecode(raw) : null;
    if (row['id'] is! String || units is! Map<String, dynamic> || units['catalogOnly'] != true) {
      throw StateError('Invalid unassigned catalog card');
    }
    if (row['stock_history'] != 0) {
      throw StateError('Unassigned catalog card has stock history');
    }
    if (row['imported_history'] != 0) {
      throw StateError('Unassigned catalog card has imported history');
    }
    return units;
  }

  static Future<void> validateAll(DatabaseExecutor db) async {
    int? last;
    while (true) {
      final rows = await db.rawQuery(
          '$_cards ${last == null ? '' : 'AND i.rowid > ?'} ORDER BY i.rowid LIMIT 256',
          [if (last != null) last]);
      for (final row in rows) {
        try {
          _validate(row);
        } on StateError catch (error) {
          throw StateError('inventory_items.warehouseId rowid=${row['seq']}: '
              '${error.message}');
        }
      }
      if (rows.length < 256) return;
      last = rows.last['seq'] as int;
    }
  }

  static Future<Map<String, dynamic>> requireClean(Transaction t, String id) async {
    final rows = await t.rawQuery('$_cards AND i.id = ?', [id]);
    if (rows.length != 1) throw StateError('Invalid unassigned catalog card');
    return _validate(rows.single);
  }

  static Future<void> bindFirstPurchase(Transaction t, String id, String warehouse) async {
    final rows = await t.query('inventory_items', where: 'id = ? AND warehouseId = ?', whereArgs: [id, '']);
    if (rows.isEmpty) return;
    final units = await requireClean(t, id);
    final card = rows.single;
    if ((await t.query('inventory_items', columns: ['id'],
        where: 'warehouseId = ? AND id <> ? AND (name = ? OR (sku <> ? AND sku = ?))',
        whereArgs: [warehouse, id, card['name'], '', card['sku']], limit: 1)).isNotEmpty) {
      throw StateError('Duplicate item or barcode in purchase warehouse');
    }
    units.remove('catalogOnly');
    await t.update('inventory_items', {'warehouseId': warehouse}, where: 'id = ?', whereArgs: [id]);
    await t.update('inventory_unit_settings', {'settings_json': jsonEncode(units)}, where: 'item_id = ?', whereArgs: [id]);
    // Both changes share the invoice transaction: any later posting failure
    // rolls back the binding as well as all journal/stock writes.
  }
}
