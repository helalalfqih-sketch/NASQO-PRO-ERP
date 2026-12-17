import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'local_database.dart';
import 'local_document_commands.dart';
import 'local_master_catalog.dart';
import 'inventory_locations.dart';
import 'stock_invoice_commands.dart';
import 'stock_quantity.dart';

/// Operational inter-warehouse transfer engine. Moves exact quantity and
/// proportional minor-unit inventory cost between warehouse locations while
/// preserving total stock quantity and valuation across warehouses.
class StockTransferCommands {
  StockTransferCommands(this.local);
  final LocalDatabase local;

  static const statePrefix = 'stock_transfer:';

  static Map<String, dynamic> _decodeSettings(Object? raw) {
    if (raw is! String || raw.trim().isEmpty) return <String, dynamic>{};
    final decoded = jsonDecode(raw);
    return decoded is Map<String, dynamic>
        ? decoded
        : Map<String, dynamic>.from(decoded as Map);
  }

  static Future<List<Map<String, dynamic>>> listTransfers(
      DatabaseExecutor db) async {
    final rows = await db.query(
      'erp_state',
      where: 'stateKey GLOB ?',
      whereArgs: ['$statePrefix*'],
      orderBy: 'rowid DESC',
      limit: 200,
    );
    if (rows.isEmpty) return <Map<String, dynamic>>[];
    final whRows = await db.query('warehouses', columns: ['id', 'name']);
    final whNames = <String, String>{
      for (final w in whRows) w['id'] as String: w['name'] as String,
    };
    final list = <Map<String, dynamic>>[];
    for (final row in rows) {
      final decoded = jsonDecode(row['payloadJson'] as String);
      if (decoded is! Map) continue;
      final tx = Map<String, dynamic>.from(decoded);
      final fromId = (tx['fromWarehouseId'] ?? '').toString();
      final toId = (tx['toWarehouseId'] ?? '').toString();
      tx['fromWarehouseName'] = whNames[fromId] ?? tx['fromWarehouseName'] ?? fromId;
      tx['toWarehouseName'] = whNames[toId] ?? tx['toWarehouseName'] ?? toId;
      list.add(tx);
    }
    list.sort((a, b) {
      final d = (b['transferDate'] ?? '')
          .toString()
          .compareTo((a['transferDate'] ?? '').toString());
      if (d != 0) return d;
      final ai = (a['id'] is int) ? a['id'] as int : 0;
      final bi = (b['id'] is int) ? b['id'] as int : 0;
      return bi.compareTo(ai);
    });
    return list;
  }

  Future<Map<String, dynamic>> postTransfer(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final fromWh = StockInvoiceCommands.identity(input['fromWarehouseId']);
    final toWh = StockInvoiceCommands.identity(input['toWarehouseId']);
    if (fromWh == toWh) {
      throw ArgumentError(
          'اختر مخزنين مختلفين (المصدر والوجهة) لإتمام التحويل المخزني.');
    }
    final rawDate = input['transferDate'];
    final transferDate = (rawDate is String && rawDate.trim().isNotEmpty)
        ? StockInvoiceCommands.date({'entryDate': rawDate.trim()})
        : DateTime.now().toUtc().toIso8601String().substring(0, 10);
    final detailsText = input['details'] is String
        ? LocalDocumentCommands.field(
            {'details': input['details']}, 'details', 600)
        : '';
    final rawLines = input['lines'];
    if (rawLines is! List || rawLines.isEmpty || rawLines.length > 100) {
      throw ArgumentError('أضف صنفًا واحدًا على الأقل للتحويل المخزني.');
    }

    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'inventory.transfer',
      payload: input,
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        final fromRows = await txn.query('warehouses',
            where: 'id = ?', whereArgs: [fromWh], limit: 1);
        final toRows = await txn.query('warehouses',
            where: 'id = ?', whereArgs: [toWh], limit: 1);
        if (fromRows.isEmpty || toRows.isEmpty) {
          throw StateError('المخزن المصدر أو الوجهة غير موجود في قاعدة البيانات.');
        }
        final fromWhName = fromRows.single['name'] as String;
        final toWhName = toRows.single['name'] as String;
        final transferId =
            await LocalMasterCatalog.allocateId(txn, 'stock_transfers', const []);

        final seenSrc = <String>{};
        final savedLines = <Map<String, dynamic>>[];

        for (var idx = 0; idx < rawLines.length; idx++) {
          final rawLine = rawLines[idx];
          if (rawLine is! Map<String, dynamic>) {
            throw ArgumentError('سطر تحويل غير صالح.');
          }
          final requestedItemId =
              StockInvoiceCommands.identity(rawLine['inventoryItemId']);
          final srcId = await InventoryLocations.resolveAtWarehouse(
              txn, requestedItemId, fromWh);
          if (srcId == null) {
            throw StateError('لا يوجد رصيد للصنف المحدد في المخزن المصدر.');
          }
          if (!seenSrc.add(srcId)) {
            throw ArgumentError(
                'لا تكرر نفس الصنف في سطرين داخل عملية تحويل واحدة.');
          }
          await LocalDatabase.requireVerifiedStock(txn, srcId);

          final srcRows = await txn.query('inventory_items',
              where: 'id = ?', whereArgs: [srcId], limit: 1);
          if (srcRows.length != 1) {
            throw StateError('الصنف غير موجود في المخزن المصدر.');
          }
          final srcRow = srcRows.single;
          final masterId = await InventoryLocations.masterId(txn, srcId);
          final unitSettingsRows = await txn.query('inventory_unit_settings',
              where: 'item_id = ?', whereArgs: [masterId], limit: 1);
          final fallbackSettingsRows = unitSettingsRows.isNotEmpty
              ? const <Map<String, Object?>>[]
              : await txn.query('inventory_unit_settings',
                  where: 'item_id = ?', whereArgs: [srcId], limit: 1);
          final settings = unitSettingsRows.isNotEmpty
              ? _decodeSettings(unitSettingsRows.single['settings_json'])
              : (fallbackSettingsRows.isEmpty
                  ? <String, dynamic>{}
                  : _decodeSettings(
                      fallbackSettingsRows.single['settings_json']));
          if (settings['isActive'] == false) {
            throw StateError(
                'الصنف «${srcRow['name']}» غير نشط ولا يمكن تحويله.');
          }

          final unitNum = rawLine['unitNum'] == 2 || rawLine['unitNum'] == 3
              ? rawLine['unitNum'] as int
              : 1;
          final c2 = settings['count2'];
          final c3 = settings['count3'];
          final u2 = (settings['unit2'] ?? '').toString().trim();
          final u3 = (settings['unit3'] ?? '').toString().trim();
          if (unitNum > 1 && (u2.isEmpty || c2 is! int || c2 <= 0)) {
            throw ArgumentError('الوحدة الثانية للصنف غير معرّفة.');
          }
          if (unitNum == 3 && (u3.isEmpty || c3 is! int || c3 <= 0)) {
            throw ArgumentError('الوحدة الثالثة للصنف غير معرّفة.');
          }
          final factor = unitNum == 3
              ? (c2 as int) * (c3 as int)
              : unitNum == 2
                  ? (c2 as int)
                  : 1;

          final qtyTicks = StockQuantity.requestedTicks(rawLine['quantity']);
          if (qtyTicks <= 0) {
            throw ArgumentError('أدخل كمية موجبة للتحويل.');
          }
          final moveTicks = StockQuantity.baseTicks(qtyTicks, factor);
          final beforeSrcTicks = StockQuantity.ticks(srcRow['quantity']);
          if (beforeSrcTicks < moveTicks) {
            throw StateError(
                'الرصيد المخزني غير كافٍ للصنف «${srcRow['name']}» في $fromWhName.');
          }

          final beforeSrcValMinor = StockInvoiceCommands.valuation(srcRow);
          final afterSrcTicks = beforeSrcTicks - moveTicks;
          final transferredMinor = afterSrcTicks == 0
              ? beforeSrcValMinor
              : StockInvoiceCommands.proportional(
                  beforeSrcValMinor, moveTicks, beforeSrcTicks);
          final afterSrcValMinor = beforeSrcValMinor - transferredMinor;
          final afterSrcQty = StockQuantity.units(afterSrcTicks);
          final afterSrcAvg = afterSrcTicks == 0
              ? 0.0
              : (afterSrcValMinor / 100.0) / afterSrcQty;

          await txn.update(
            'inventory_items',
            {
              'quantity': afterSrcQty.toDouble(),
              'avgCost': afterSrcAvg,
            },
            where: 'id = ?',
            whereArgs: [srcId],
          );

          final destId =
              await InventoryLocations.purchase(txn, srcId, toWh);
          if (destId == srcId) {
            throw StateError('تعذّر إنشاء رصيد الصنف في المخزن الوجهة.');
          }
          await LocalDatabase.requireVerifiedStock(txn, destId);
          final destRow = (await txn.query('inventory_items',
                  where: 'id = ?', whereArgs: [destId], limit: 1))
              .single;
          final srcCurrency = (settings['currencyCode'] ?? 'ريال').toString();
          final destSettingsRows = await txn.query('inventory_unit_settings',
              where: 'item_id = ?', whereArgs: [destId], limit: 1);
          final destSettings = destSettingsRows.isEmpty
              ? settings
              : _decodeSettings(destSettingsRows.single['settings_json']);
          final destCurrency =
              (destSettings['currencyCode'] ?? srcCurrency).toString();
          if (srcCurrency != destCurrency) {
            throw StateError('عملة الصنف بين المخزنين غير متطابقة.');
          }

          final beforeDstTicks = StockQuantity.ticks(destRow['quantity']);
          final beforeDstValMinor = StockInvoiceCommands.valuation(destRow);
          final afterDstTicks = beforeDstTicks + moveTicks;
          final afterDstValMinor = beforeDstValMinor + transferredMinor;
          final afterDstQty = StockQuantity.units(afterDstTicks);
          final afterDstAvg = afterDstTicks == 0
              ? 0.0
              : (afterDstValMinor / 100.0) / afterDstQty;

          await txn.update(
            'inventory_items',
            {
              'quantity': afterDstQty.toDouble(),
              'avgCost': afterDstAvg,
            },
            where: 'id = ?',
            whereArgs: [destId],
          );

          final moveUnits = StockQuantity.units(moveTicks).toDouble();
          await txn.insert('stock_movements', {
            'id': 'tx:$transferId:$idx:out',
            'item_id': srcId,
            'quantity_delta': -moveUnits,
            'operation_id': operationId,
          });
          await txn.insert('stock_movements', {
            'id': 'tx:$transferId:$idx:in',
            'item_id': destId,
            'quantity_delta': moveUnits,
            'operation_id': operationId,
          });

          final unitLabel = unitNum == 3
              ? u3
              : unitNum == 2
                  ? u2
                  : (srcRow['unit'] as String);
          final lineDetails = rawLine['details'] is String
              ? (rawLine['details'] as String).trim()
              : '';
          savedLines.add({
            'inventoryItemId': masterId,
            'sourceItemId': srcId,
            'destinationItemId': destId,
            'itemName': srcRow['name'],
            'quantity': StockQuantity.units(qtyTicks),
            'unit': unitLabel,
            'unitNum': unitNum,
            'details': lineDetails,
            'expiryDate': (settings['expiryDate'] ?? '').toString(),
            'postedBaseUnits': StockQuantity.units(moveTicks),
            'postedCostMinor': transferredMinor,
            'currency': srcCurrency,
          });
        }

        final record = {
          'id': transferId,
          'fromWarehouseId': fromWh,
          'fromWarehouseName': fromWhName,
          'toWarehouseId': toWh,
          'toWarehouseName': toWhName,
          'transferDate': transferDate,
          'details': detailsText.isEmpty
              ? 'تحويل مخزني من $fromWhName إلى $toWhName'
              : detailsText,
          'lines': savedLines,
          'sourceOrigin': 'native',
        };
        await txn.insert(
          'erp_state',
          {
            'stateKey': '$statePrefix$transferId',
            'payloadJson': jsonEncode(record),
            'updatedAt': DateTime.now().toUtc().toIso8601String(),
          },
          conflictAlgorithm: ConflictAlgorithm.abort,
        );
        return {'transfer': record};
      },
    );
  }
}
