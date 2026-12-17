import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'automatic_posting_setup.dart';
import 'inventory_locations.dart';
import 'local_database.dart';
import 'local_master_catalog.dart';
import 'native_financial_numbers.dart';
import 'stock_invoice_commands.dart';
import 'stock_quantity.dart';
import 'unassigned_catalog.dart';

/// Explicit warehouse-scoped opening stock, stock adjustment, and physical
/// count reconciliation engine. Catalog creation never triggers these writes.
class StockAdjustmentCommands {
  StockAdjustmentCommands(this.local);
  final LocalDatabase local;

  static const statePrefix = 'stock_adjustment:';
  static const allowedOperations = {
    'opening-stock',
    'stock-adjustment',
    'reconciliation',
  };

  static Map<String, dynamic> _decodeSettings(Object? raw) {
    if (raw is! String || raw.trim().isEmpty) return <String, dynamic>{};
    final decoded = jsonDecode(raw);
    return decoded is Map<String, dynamic>
        ? decoded
        : Map<String, dynamic>.from(decoded as Map);
  }

  static Future<List<Map<String, dynamic>>> listAdjustments(
      DatabaseExecutor db) async {
    final rows = await db.query(
      'erp_state',
      where: 'stateKey GLOB ?',
      whereArgs: ['$statePrefix*'],
      orderBy: 'rowid ASC',
    );
    return rows
        .map((r) => Map<String, dynamic>.from(
            jsonDecode(r['payloadJson'] as String) as Map))
        .toList();
  }

  Future<Map<String, dynamic>> postOperation(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'inventory.operation',
      payload: input,
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        return _applyOperationInTxn(txn, operationId, input);
      },
    );
  }

  Future<Map<String, dynamic>> importOpeningStock(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) async {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final rawRows = input['rows'];
    if (rawRows is! List || rawRows.isEmpty || rawRows.length > 10000) {
      throw ArgumentError('أدخل من 1 إلى 10000 سطر رصيد افتتاحي صالح.');
    }
    final db = await local.database;
    return db.transaction((txn) async {
      return local.commitOperationInTransaction(
        txn,
        workspaceId: workspaceId,
        operationId: operationId,
        operationType: 'inventory.opening_stock_import',
        payload: input,
        apply: (t) async {
          await StockInvoiceCommands.workspace(t, workspaceId);
          final whRows = await t.query('warehouses', columns: ['id', 'name']);
          final whById = <String, String>{
            for (final w in whRows) w['id'] as String: w['name'] as String,
          };
          final whByName = <String, String>{
            for (final w in whRows)
              (w['name'] as String).trim().toLowerCase(): w['id'] as String,
          };
          final seenPairs = <String>{};
          final totalsByCurrency = <String, Map<String, dynamic>>{};
          var insertedBalances = 0;

          for (var i = 0; i < rawRows.length; i++) {
            final row = rawRows[i];
            if (row is! Map<String, dynamic>) {
              throw ArgumentError('السطر ${i + 1}: صيغة السطر غير صالحة.');
            }
            final rawWhId = (row['warehouseId'] ?? '').toString().trim();
            final rawWhName =
                (row['warehouseName'] ?? '').toString().trim().toLowerCase();
            final warehouseId = whById.containsKey(rawWhId)
                ? rawWhId
                : whByName[rawWhName];
            if (warehouseId == null || warehouseId.isEmpty) {
              throw StateError(
                  'السطر ${i + 1}: المخزن غير موجود في قاعدة البيانات.');
            }

            final rawItemId = (row['itemId'] ?? '').toString().trim();
            final rawSku = (row['sku'] ?? '').toString().trim();
            String? resolvedItemId;
            if (rawItemId.isNotEmpty) {
              final byId = await t.query('inventory_items',
                  columns: ['id'], where: 'id = ?', whereArgs: [rawItemId], limit: 1);
              if (byId.isNotEmpty) resolvedItemId = byId.single['id'] as String;
            }
            if (resolvedItemId == null && rawSku.isNotEmpty) {
              final bySku = await t.query('inventory_items',
                  columns: ['id'], where: 'sku = ?', whereArgs: [rawSku], limit: 2);
              for (final candidate in bySku) {
                final candId = candidate['id'] as String;
                final master = await InventoryLocations.masterId(t, candId);
                resolvedItemId ??= master;
              }
            }
            if (resolvedItemId == null) {
              throw StateError(
                  'السطر ${i + 1}: بطاقة الصنف غير موجودة؛ استورد ملف الأصناف أولًا.');
            }
            final masterId = await InventoryLocations.masterId(t, resolvedItemId);
            final pairKey = '$masterId::$warehouseId';
            if (!seenPairs.add(pairKey)) {
              throw StateError('السطر ${i + 1}: تكرار الصنف والمخزن داخل الدفعة.');
            }

            final unitCostVal = row['unitCost'];
            if (unitCostVal is! num || !unitCostVal.isFinite || unitCostVal < 0) {
              throw ArgumentError(
                  'السطر ${i + 1}: أدخل تكلفة افتتاحية غير سالبة.');
            }
            final opResult = await _applyOperationInTxn(
              t,
              '$operationId:$i',
              {
                'operationKind': 'opening-stock',
                'itemId': masterId,
                'warehouseId': warehouseId,
                'quantity': row['quantity'],
                'mode': 'delta',
                'unitNum': row['unitNum'] ?? 1,
                'unitCost': unitCostVal,
                'currency': row['currencyCode'],
                'entryDate': row['entryDate'],
                'details': 'استيراد رصيد افتتاحي مخزني',
              },
            );

            final applied = opResult['operation'] as Map<String, dynamic>;
            final cur = (applied['currency'] ?? 'ريال').toString();
            final baseQty = (applied['baseQuantity'] as num).toDouble();
            final deltaMinor = applied['deltaValueMinor'] as int;
            final bucket = totalsByCurrency.putIfAbsent(
              cur,
              () => {
                'currencyCode': cur,
                'rowsCount': 0,
                'totalBaseUnits': 0.0,
                'totalMinor': 0,
              },
            );
            bucket['rowsCount'] = (bucket['rowsCount'] as int) + 1;
            bucket['totalBaseUnits'] =
                (bucket['totalBaseUnits'] as double) + baseQty;
            bucket['totalMinor'] = (bucket['totalMinor'] as int) + deltaMinor;
            insertedBalances++;
          }

          return {
            'insertedBalances': insertedBalances,
            'replayed': false,
            'reconciliationByCurrency': totalsByCurrency.values
                .map((b) => {
                      'currencyCode': b['currencyCode'],
                      'rowsCount': b['rowsCount'],
                      'totalBaseUnits': b['totalBaseUnits'],
                      'totalValue':
                          NativeReportDecimal.fromMinor(b['totalMinor'] as int)
                              .toDouble(),
                    })
                .toList(),
          };
        },
      );
    });
  }

  Future<Map<String, dynamic>> _applyOperationInTxn(
    Transaction txn,
    String operationKey,
    Map<String, dynamic> input,
  ) async {
    final opKind = (input['operationKind'] ?? '').toString();
    if (!allowedOperations.contains(opKind)) {
      throw ArgumentError('نوع العملية المخزنية غير مدعوم.');
    }
    final itemId = StockInvoiceCommands.identity(input['itemId']);
    final warehouseId = StockInvoiceCommands.identity(input['warehouseId']);
    final whRows = await txn.query('warehouses',
        where: 'id = ?', whereArgs: [warehouseId], limit: 1);
    if (whRows.isEmpty) {
      throw StateError('المخزن المحدد غير موجود.');
    }
    final warehouseName = whRows.single['name'] as String;
    final rawDate = input['entryDate'];
    final entryDate = (rawDate is String && rawDate.trim().isNotEmpty)
        ? StockInvoiceCommands.date({'entryDate': rawDate.trim()})
        : DateTime.now().toUtc().toIso8601String().substring(0, 10);

    final masterId = await InventoryLocations.masterId(txn, itemId);
    final masterRows = await txn.query('inventory_items',
        where: 'id = ?', whereArgs: [masterId], limit: 1);
    if (masterRows.length != 1) {
      throw StateError('بطاقة الصنف غير موجودة.');
    }
    final masterRow = masterRows.single;
    final masterSettingsRows = await txn.query('inventory_unit_settings',
        where: 'item_id = ?', whereArgs: [masterId], limit: 1);
    final masterSettings = masterSettingsRows.isEmpty
        ? <String, dynamic>{}
        : _decodeSettings(masterSettingsRows.single['settings_json']);

    String? targetRowId =
        await InventoryLocations.resolveAtWarehouse(txn, masterId, warehouseId);
    final mode = input['mode'] == 'delta'
        ? 'delta'
        : opKind == 'opening-stock'
            ? 'delta'
            : 'set';
    final rawQtyObj = input['quantity'];
    if (rawQtyObj is! num || !rawQtyObj.isFinite) {
      throw ArgumentError('الكمية غير صالحة.');
    }
    final isNegativeDelta = mode == 'delta' && rawQtyObj < 0;

    if (targetRowId == null) {
      if (isNegativeDelta) {
        throw StateError('لا يمكن خصم مخزون غير موجود في هذا المخزن.');
      }
      if (masterRow['warehouseId'] == '') {
        await UnassignedCatalog.bindFirstPurchase(txn, masterId, warehouseId);
        targetRowId = masterId;
      } else {
        targetRowId =
            await InventoryLocations.purchase(txn, masterId, warehouseId);
      }
    } else {
      await LocalDatabase.requireVerifiedStock(txn, targetRowId);
    }

    final targetRow = (await txn.query('inventory_items',
            where: 'id = ?', whereArgs: [targetRowId], limit: 1))
        .single;
    final unitNum =
        input['unitNum'] == 2 || input['unitNum'] == 3 ? input['unitNum'] as int : 1;
    final c2 = masterSettings['count2'];
    final c3 = masterSettings['count3'];
    final u2 = (masterSettings['unit2'] ?? '').toString().trim();
    final u3 = (masterSettings['unit3'] ?? '').toString().trim();
    if (unitNum > 1 && (u2.isEmpty || c2 is! int || c2 <= 0)) {
      throw ArgumentError('الوحدة الثانية غير معرّفة في بطاقة الصنف.');
    }
    if (unitNum == 3 && (u3.isEmpty || c3 is! int || c3 <= 0)) {
      throw ArgumentError('الوحدة الثالثة غير معرّفة في بطاقة الصنف.');
    }
    final factor = unitNum == 3
        ? (c2 as int) * (c3 as int)
        : unitNum == 2
            ? (c2 as int)
            : 1;

    final signedTicks = rawQtyObj < 0
        ? -StockQuantity.baseTicks(StockQuantity.requestedTicks(-rawQtyObj), factor)
        : StockQuantity.baseTicks(StockQuantity.requestedTicks(rawQtyObj), factor);

    final beforeTicks = StockQuantity.ticks(targetRow['quantity']);
    final beforeValMinor = StockInvoiceCommands.valuation(targetRow);
    if (opKind == 'opening-stock' && beforeTicks != 0) {
      throw StateError(
          'الصنف «${targetRow['name']}» لديه رصيد مسجل مسبقًا في هذا المخزن؛ استخدم تسوية الجرد.');
    }
    if (opKind == 'opening-stock' && signedTicks <= 0) {
      throw ArgumentError('أدخل كمية افتتاحية موجبة.');
    }

    final afterTicks = mode == 'delta' ? beforeTicks + signedTicks : signedTicks;
    if (afterTicks < 0 || afterTicks > StockQuantity.maxTicks) {
      throw StateError('يمنع أن تكون الكمية المخزنية الناتجة سالبة.');
    }
    final deltaTicks = afterTicks - beforeTicks;

    final rawCost = input['unitCost'];
    if (rawCost != null && (rawCost is! num || !rawCost.isFinite || rawCost < 0)) {
      throw ArgumentError('تكلفة الوحدة غير صالحة.');
    }
    final itemCurrency =
        (input['currency'] ?? masterSettings['currencyCode'] ?? 'ريال')
            .toString()
            .trim();
    final baseUnitCost = rawCost is num
        ? (rawCost / factor)
        : ((targetRow['avgCost'] as num?)?.toDouble() ?? 0.0);

    int afterValMinor;
    int deltaValMinor;
    if (mode == 'set' && opKind == 'reconciliation' && rawCost != null) {
      final targetQty = StockQuantity.units(afterTicks);
      afterValMinor = afterTicks == 0
          ? 0
          : StockQuantity.valueMinor(targetQty, baseUnitCost);
      deltaValMinor = afterValMinor - beforeValMinor;
    } else if (deltaTicks > 0) {
      final addQty = StockQuantity.units(deltaTicks);
      final addMinor = StockQuantity.valueMinor(addQty, baseUnitCost);
      afterValMinor = beforeValMinor + addMinor;
      deltaValMinor = addMinor;
    } else if (deltaTicks < 0) {
      final outTicks = -deltaTicks;
      final outMinor = afterTicks == 0
          ? beforeValMinor
          : StockInvoiceCommands.proportional(
              beforeValMinor, outTicks, beforeTicks);
      afterValMinor = beforeValMinor - outMinor;
      deltaValMinor = -outMinor;
    } else {
      afterValMinor = beforeValMinor;
      deltaValMinor = 0;
    }

    final afterUnits = StockQuantity.units(afterTicks);
    final afterAvg =
        afterTicks == 0 ? 0.0 : (afterValMinor / 100.0) / afterUnits;

    await txn.update(
      'inventory_items',
      {
        'quantity': afterUnits.toDouble(),
        'avgCost': afterAvg,
      },
      where: 'id = ?',
      whereArgs: [targetRowId],
    );

    final opSeq =
        await LocalMasterCatalog.allocateId(txn, 'stock_adjustments', const []);
    final opRecordId = 'adj:$opSeq';
    final deltaUnits = deltaTicks < 0
        ? -StockQuantity.units(-deltaTicks).toDouble()
        : StockQuantity.units(deltaTicks).toDouble();

    if (deltaTicks != 0) {
      await txn.insert('stock_movements', {
        'id': opRecordId,
        'item_id': targetRowId,
        'quantity_delta': deltaUnits,
        'operation_id': operationKey,
      });
    }

    String? journalId;
    if (deltaValMinor != 0) {
      final code = LocalMasterCatalog.currencyCodes[itemCurrency];
      if (code == null) {
        throw StateError('عملة الصنف غير مدعومة في القيود المحاسبية المحلية.');
      }
      final roles = await AutomaticPostingSetup.ensure(txn, code);
      final inventoryAccountId = roles['inventory']!;
      final contraKey = opKind == 'opening-stock' ? 'opening' : 'adjustment';
      final contraAccountId = roles[contraKey]!;
      final absMinor = deltaValMinor.abs();
      journalId = 'journal:$opRecordId';
      await StockInvoiceCommands.journal(
        txn,
        journalId,
        code,
        deltaValMinor > 0
            ? [
                StockInvoiceCommands.leg(inventoryAccountId, absMinor, true),
                StockInvoiceCommands.leg(contraAccountId, absMinor, false),
              ]
            : [
                StockInvoiceCommands.leg(contraAccountId, absMinor, true),
                StockInvoiceCommands.leg(inventoryAccountId, absMinor, false),
              ],
      );
    }

    final unitLabel = unitNum == 3
        ? u3
        : unitNum == 2
            ? u2
            : (targetRow['unit'] as String);
    final opPayload = {
      'id': opRecordId,
      'operationKind': opKind,
      'itemId': masterId,
      'warehouseRowId': targetRowId,
      'warehouseId': warehouseId,
      'warehouseName': warehouseName,
      'unit': unitLabel,
      'unitNum': unitNum,
      'baseQuantity': StockQuantity.units(deltaTicks.abs()),
      'effectQty': deltaUnits,
      'deltaValueMinor': deltaValMinor,
      'afterQuantity': afterUnits,
      'afterAvgCost': afterAvg,
      'afterValueMinor': afterValMinor,
      'currency': itemCurrency,
      'entryDate': entryDate,
      'details': (input['details'] ?? '').toString().trim(),
      'journalId': journalId,
    };

    await txn.insert(
      'erp_state',
      {
        'stateKey': '$statePrefix$opRecordId',
        'payloadJson': jsonEncode(opPayload),
        'updatedAt': DateTime.now().toUtc().toIso8601String(),
      },
      conflictAlgorithm: ConflictAlgorithm.abort,
    );

    final updatedRows = await txn.query('inventory_items',
        where: 'id = ?', whereArgs: [targetRowId], limit: 1);
    final updated = Map<String, dynamic>.from(updatedRows.single);
    updated.addAll(masterSettings);
    if (masterId != targetRowId) {
      updated['catalogSourceItemId'] = masterId;
    }

    return {
      'ok': true,
      'replayed': false,
      'operation': opPayload,
      'item': updated,
    };
  }
}
