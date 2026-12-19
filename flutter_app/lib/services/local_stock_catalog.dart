import 'local_reference_guards.dart';
import 'tabular_import_limits.dart';
import 'stock_quantity_approval_state.dart';
import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'local_database.dart';
import 'stock_invoice_commands.dart';
import 'local_document_commands.dart';
import 'local_master_catalog.dart';
import 'stock_quantity.dart';
import 'unassigned_catalog.dart';
import 'automatic_stock_baseline.dart';
import 'inventory_locations.dart';

class LocalStockCatalog {
  LocalStockCatalog(this.local);
  final LocalDatabase local;
  Future<String> createWarehouse(String workspace,String key,Map<String,dynamic> input,{String? existingId}) async {
    final id=StockInvoiceCommands.identity(existingId??'wh_$key');
    final name=LocalDocumentCommands.field(input,'name',100).trim();
    final details=LocalDocumentCommands.field(input,'details',300);
    final isDefault=input['isDefault']??false;
    if(name.isEmpty||isDefault is! bool) throw ArgumentError('Invalid warehouse');
    final data=<String,dynamic>{'id':id,'name':name,'details':details,'isDefault':isDefault?1:0};
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:existingId==null?'warehouse.create':'warehouse.update',payload:data,
      apply:(txn)async{
        await StockInvoiceCommands.workspace(txn,workspace);
        if((await txn.query('warehouses',where:'name = ? AND id <> ?',whereArgs:[name,id])).isNotEmpty) throw ArgumentError('Duplicate warehouse');
        if(existingId!=null&&(await txn.query('warehouses',where:'id = ?',whereArgs:[id])).length!=1)throw StateError('Warehouse missing');
        if(isDefault) await txn.update('warehouses',{'isDefault':0});
        if(existingId==null){await txn.insert('warehouses',data);}
        else{await txn.update('warehouses',data,where:'id = ?',whereArgs:[id]);}
        return {'id':id};
      });
    return id;
  }
  Future<void> deleteWarehouse(String workspace,String key,String id)async{
    StockInvoiceCommands.identity(id);
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:'warehouse.delete',payload:{'id':id},apply:(t)async{
      await LocalMasterCatalog.requireLocal(t,workspace);
      final rows=await t.query('warehouses',where:'id = ?',whereArgs:[id]);if(rows.isEmpty)throw StateError('المخزن غير موجود');
      await LocalReferenceGuards.check(t,id,{'warehouseId','fromWarehouseId','toWarehouseId'});
      for(final table in ['inventory_items','ledger_entries']){
        if((await t.query(table,where:'warehouseId = ?',whereArgs:[id],limit:1)).isNotEmpty)throw StateError('المخزن مرتبط بأصناف أو مستندات؛ انقل المراجع قبل الحذف');
      }
      final archived=await t.query('legacy_operational_rows');
      if(archived.any((r)=>LocalReferenceGuards.contains(jsonDecode(r['row_json'] as String),id,{'warehouseId','fromWarehouseId','toWarehouseId'})))throw StateError('المخزن مرتبط بتاريخ مستورد محفوظ');
      await t.delete('warehouses',where:'id = ?',whereArgs:[id]);return {'deleted':true};
    });
  }
  static Map<String,dynamic> unitSettings(Map<String,dynamic> input,String unit){
    final units=<String,dynamic>{};
    for(final n in [2,3]){
      final name=LocalDocumentCommands.field(input,'unit$n',32).trim();
      if(name.isEmpty)continue;
      final count=StockInvoiceCommands.qty(input['count$n']);
      if(count<1||name==unit||units['unit2']==name)throw ArgumentError('Invalid unit conversion');
      units['unit$n']=name;units['count$n']=count;
      if(input['sprice$n']!=null)units['sprice$n']=StockInvoiceCommands.money(input['sprice$n'])/100;
    }
    if(units.containsKey('unit3')){
      if(!units.containsKey('unit2'))throw ArgumentError('Third unit requires second unit');
      StockInvoiceCommands.qty((units['count2'] as int)*(units['count3'] as int));
    }
    final defaultUnit=StockInvoiceCommands.qty(input['defaultUnit']??1);
    if(defaultUnit!=1&&!units.containsKey('unit$defaultUnit'))throw ArgumentError('Default unit missing');
    units['defaultUnit']=defaultUnit;
    if(input['catalogReferenceCost']!=null)units['catalogReferenceCost']=StockInvoiceCommands.money(input['catalogReferenceCost'])/100;
    if(input['sellingPrice']!=null)units['sellingPrice']=StockInvoiceCommands.money(input['sellingPrice'])/100;
    // Catalog purchase defaults never contribute to stock cost or postings.
    // Omitted updates retain the saved setting; explicit null removes it.
    if(input['defaultPurchasePrice']!=null)units['defaultPurchasePrice']=StockInvoiceCommands.money(input['defaultPurchasePrice'])/100;
    final rawLegacyId = input['legacyId'];
    if (rawLegacyId is int && rawLegacyId > 0) {
      units['legacyId'] = rawLegacyId;
    } else if (rawLegacyId is String && RegExp(r'^\d+$').hasMatch(rawLegacyId.trim())) {
      final parsedLegacy = int.tryParse(rawLegacyId.trim());
      if (parsedLegacy != null && parsedLegacy > 0) units['legacyId'] = parsedLegacy;
    }
    if(input['isActive']!=null&&input['isActive'] is! bool)throw ArgumentError('Invalid active flag');
    units['isActive']=input['isActive']??true;
    final classification = LocalDocumentCommands.field(input, 'classification', 80).trim();
    if (classification.isNotEmpty) {
      units['classification'] = classification;
    } else if (input.containsKey('classification')) {
      units.remove('classification');
    }
    final rawExpiry = input['expiryDate'];
    final normalizedExpiry = normalizeCatalogExpiryDate(rawExpiry);
    if (rawExpiry != null && rawExpiry.toString().trim().isNotEmpty && normalizedExpiry == null) {
      throw ArgumentError('Invalid expiry date');
    }
    units['expiryDate'] = normalizedExpiry ?? '';
    units['currencyCode']=input['currencyCode']??'ريال';
    if(units['currencyCode']!='ريال')throw ArgumentError('Stock posting supports only base currency');
    return units;
  }

  static String? normalizeCatalogExpiryDate(dynamic raw) {
    if (raw == null) return null;
    if (raw is num) {
      final whole = raw.floor();
      if (!raw.isFinite || whole < 1 || whole > 109574 || whole == 60) return null;
      final base = whole < 60 ? DateTime.utc(1899, 12, 31) : DateTime.utc(1899, 12, 30);
      final dt = base.add(Duration(days: whole));
      if (dt.year < 1900 || dt.year > 2150) return null;
      return '${dt.year.toString().padLeft(4, '0')}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
    }
    final cleanedDigits = raw
        .toString()
        .replaceAll(RegExp(r'[\u200E\u200F\u202A-\u202E\u2066-\u2069]'), '')
        .replaceAllMapped(RegExp(r'[٠-٩]'), (m) => String.fromCharCode(m.group(0)!.codeUnitAt(0) - 0x0660 + 48))
        .replaceAllMapped(RegExp(r'[۰-۹]'), (m) => String.fromCharCode(m.group(0)!.codeUnitAt(0) - 0x06f0 + 48))
        .trim();
    if (cleanedDigits.isEmpty) return null;
    final dateOnly = cleanedDigits
        .replaceFirst(RegExp(r'[T\s]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*(?:ص|م|AM|PM|am|pm|Z|[+-]\d{2}:?\d{2}))?$', caseSensitive: false), '')
        .trim();
    if (dateOnly.isEmpty) return null;

    String? formatIfValid(int y, int m, int d) {
      if (y < 1900 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return null;
      final dt = DateTime.utc(y, m, d);
      if (dt.year != y || dt.month != m || dt.day != d) return null;
      return '${y.toString().padLeft(4, '0')}-${m.toString().padLeft(2, '0')}-${d.toString().padLeft(2, '0')}';
    }

    final ymd = RegExp(r'^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$').firstMatch(dateOnly);
    if (ymd != null) {
      return formatIfValid(int.parse(ymd.group(1)!), int.parse(ymd.group(2)!), int.parse(ymd.group(3)!));
    }
    final dmy = RegExp(r'^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$').firstMatch(dateOnly);
    if (dmy != null) {
      final a = int.parse(dmy.group(1)!);
      final b = int.parse(dmy.group(2)!);
      final y = int.parse(dmy.group(3)!);
      final day = (b > 12 && a <= 12) ? b : a;
      final month = (b > 12 && a <= 12) ? a : b;
      return formatIfValid(y, month, day);
    }
    return null;
  }

  static Future<Map<String,dynamic>> settings(Transaction t,String id)async{
    final saved=await t.query('inventory_unit_settings',where:'item_id = ?',whereArgs:[id]);
    final raw=await t.query('legacy_operational_rows',columns:['row_json'],where:'collection = ? AND record_id = ?',whereArgs:['inventory',id]);
    final archived=raw.isEmpty?<String,dynamic>{}:jsonDecode(raw.single['row_json'] as String) as Map<String,dynamic>;
    final old=saved.isEmpty?<String,dynamic>{}:jsonDecode(saved.single['settings_json'] as String) as Map<String,dynamic>;
    return {for(final k in ['isActive','expiryDate','currencyCode'])if(archived[k]!=null)k:archived[k],...old};
  }

  static Future<bool> _hasDirectHistory(Transaction t, String id) async {
    return await AutomaticStockBaseline.forItem(t, id) != null ||
        (await StockQuantityApprovalState.read(t)).containsKey(id) ||
        (await t.query('invoice_lines', where: 'item_id = ?', whereArgs: [id], limit: 1)).isNotEmpty ||
        (await t.query('stock_movements', where: 'item_id = ?', whereArgs: [id], limit: 1)).isNotEmpty ||
        (await t.query('legacy_operational_rows', where: 'collection = ? AND record_id = ?', whereArgs: ['inventory', id], limit: 1)).isNotEmpty ||
        (await t.query('legacy_stock_openings', where: 'item_id = ? OR source_item_id = ?', whereArgs: [id, id], limit: 1)).isNotEmpty;
  }

  static Future<bool> hasHistory(Transaction t, String id) async {
    if (await InventoryLocations.link(t, id) != null || await _hasDirectHistory(t, id)) {
      return true;
    }
    final family = await InventoryLocations.familyIds(t, id);
    if (family.length > 1) return true;
    return false;
  }

  static Future<void> assertUnique(Transaction t, String id, String wh, String name, String sku) async {
    // Catalog identities (name and non-empty barcode) are workspace-unique across
    // distinct item families, while linked multi-warehouse locations of the SAME
    // family legitimately share the master card's name and barcode.
    final family = await InventoryLocations.familyIds(t, id);
    final excluded = family.toSet()..add(id);
    final placeholders = List.filled(excluded.length, '?').join(',');
    if ((await t.query(
      'inventory_items',
      where: 'id NOT IN ($placeholders) AND (name = ? OR (sku <> ? AND sku = ?))',
      whereArgs: [...excluded, name, '', sku],
      limit: 1,
    )).isNotEmpty) {
      throw ArgumentError('Duplicate item or barcode');
    }
  }

  static ({Map<String,dynamic> item,Map<String,dynamic> units}) newItemValues(String id,Map<String,dynamic> input){
    final name=LocalDocumentCommands.field(input,'name',120).trim(),sku=LocalDocumentCommands.field(input,'sku',64);
    final unit=LocalDocumentCommands.field(input,'unit',32,fallback:'حبة').trim();
    final rawWarehouse=input['warehouseId'];
    final wh=rawWarehouse==null||rawWarehouse==''?'':StockInvoiceCommands.identity(rawWarehouse),min=input['minThreshold']??0;
    final units=unitSettings(input,unit);
    if(name.isEmpty||unit.isEmpty||min is! num||!min.isFinite||min<0||
        (input['quantity']??0)!=0||(input['avgCost']??0)!=0||input['quantityUnverified']==true)
      throw ArgumentError('New item requires zero stock and cost; post purchases or an approved opening');
    if(wh.isEmpty)units['catalogOnly']=true;
    return (item:{'id':id,'name':name,'sku':sku,'unit':unit,'warehouseId':wh,
      'quantity':0,'avgCost':0,'minThreshold':min.toDouble()},units:units);
  }

  Future<void> insertItem(Transaction t,String id,Map<String,dynamic> input)async{
    final values=newItemValues(id,input),wh=values.item['warehouseId'] as String;
    if(wh.isNotEmpty&&(await t.query('warehouses',where:'id = ?',whereArgs:[wh])).isEmpty)throw ArgumentError('Warehouse missing');
    await assertUnique(t,id,wh,values.item['name'] as String,values.item['sku'] as String);
    await t.insert('inventory_items',values.item);
    await t.insert('inventory_unit_settings',{'item_id':id,'settings_json':jsonEncode(values.units)});
  }

  Future<String> createItem(String workspace,String key,Map<String,dynamic> input)async{
    final id=StockInvoiceCommands.identity('item_$key');
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:'inventory.create',payload:{'id':id,'input':input},
      apply:(t)async{
        await StockInvoiceCommands.workspace(t,workspace);
        await insertItem(t,id,input);
        return {'id':id};
      });
    return id;
  }

  Future<void> editItem(Transaction t,String id,Map<String,dynamic> input)async{
    final rows=await t.query('inventory_items',where:'id = ?',whereArgs:[id]);
    if(rows.length!=1)throw StateError('Stock item missing');
    final old=rows.single,oldUnits=await settings(t,id);
    final q=old['quantity'] as num,cost=old['avgCost'] as num;
    if(input.containsKey('quantity')&&StockQuantity.balanceTicks(input['quantity'])!=StockQuantity.balanceTicks(q)||
       input.containsKey('avgCost')&&(input['avgCost'] is! num||(input['avgCost'] as num).isFinite==false||
         ((input['avgCost'] as num)-cost).abs()>0.0000001)||
       input.containsKey('quantityUnverified')&&input['quantityUnverified']!=
         ((await t.query('legacy_unverified_stock',where:'item_id = ?',whereArgs:[id],limit:1)).isNotEmpty&&
          !(await StockQuantityApprovalState.read(t)).containsKey(id)))
      throw StateError('Stock quantities and valuation require balanced posting');
    final merged=<String,dynamic>{...old,...oldUnits,...input};
    final name=LocalDocumentCommands.field(merged,'name',120).trim(),sku=LocalDocumentCommands.field(merged,'sku',64);
    final unit=LocalDocumentCommands.field(merged,'unit',32,fallback:'حبة').trim();
    final wh=merged['warehouseId']==''?'':StockInvoiceCommands.identity(merged['warehouseId']),min=merged['minThreshold']??0;
    if(old['warehouseId']==''){
      await UnassignedCatalog.requireClean(t,id);
      if(wh.isNotEmpty)throw ArgumentError('Catalog warehouse is selected when posting a purchase');
    }
    if(name.isEmpty||unit.isEmpty||min is! num||!min.isFinite||min<0)throw ArgumentError('Invalid stock catalog');
    // Normalization does not require old legacy unit settings to be repaired
    // merely to edit a name. Changes to conversion/warehouse require no history across the family.
    final family = await InventoryLocations.familyIds(t, id);
    bool familyHasBalanceOrHistory = q != 0 || await hasHistory(t, id);
    if (!familyHasBalanceOrHistory) {
      for (final memberId in family) {
        if (memberId == id) continue;
        final mRows = await t.query('inventory_items', where: 'id = ?', whereArgs: [memberId]);
        if (mRows.isNotEmpty && ((mRows.single['quantity'] as num) != 0 || await _hasDirectHistory(t, memberId))) {
          familyHasBalanceOrHistory = true;
          break;
        }
      }
    }
    final changesUnits=['unit2','count2','unit3','count3'].any((k)=>input.containsKey(k)&&(input[k]??'')!=(oldUnits[k]??''));
    final physicalChange=unit!=old['unit']||wh!=old['warehouseId']||changesUnits;
    if(physicalChange&&familyHasBalanceOrHistory)throw StateError('Use a stock transaction; historical unit conversions cannot change');
    final units=unitSettings(merged,unit);
    if(wh.isEmpty){units['catalogOnly']=true;}
    else if((await t.query('warehouses',where:'id = ?',whereArgs:[wh])).isEmpty)throw StateError('Warehouse missing');
    await assertUnique(t,id,wh,name,sku);
    await t.update('inventory_items',{'name':name,'sku':sku,'unit':unit,'warehouseId':wh,'minThreshold':min},
      where:'id = ?',whereArgs:[id]);
    await t.insert('inventory_unit_settings',{'item_id':id,'settings_json':jsonEncode(units)},conflictAlgorithm:ConflictAlgorithm.replace);
    // Propagate master catalog attributes across all linked warehouse location rows
    // without touching each row's warehouseId, quantity, or avgCost.
    final siblingUnits = Map<String, dynamic>.from(units)..remove('catalogOnly');
    for (final memberId in family) {
      if (memberId == id) continue;
      final mRows = await t.query('inventory_items', where: 'id = ?', whereArgs: [memberId]);
      if (mRows.isEmpty) continue;
      final mWh = mRows.single['warehouseId'] as String? ?? '';
      await t.update('inventory_items', {'name': name, 'sku': sku, 'unit': unit, 'minThreshold': min},
        where: 'id = ?', whereArgs: [memberId]);
      final memberUnits = Map<String, dynamic>.from(siblingUnits);
      if (mWh.isEmpty) memberUnits['catalogOnly'] = true;
      await t.insert('inventory_unit_settings', {'item_id': memberId, 'settings_json': jsonEncode(memberUnits)},
        conflictAlgorithm: ConflictAlgorithm.replace);
    }
  }

  Future<void> updateItem(String workspace,String key,String id,Map<String,dynamic> input)async{
    StockInvoiceCommands.identity(id);
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:'inventory.update',payload:{'id':id,'updates':input},
      apply:(t)async{await StockInvoiceCommands.workspace(t,workspace);await editItem(t,id,input);return {'id':id};});
  }

  Future<void> deleteItem(String workspace,String key,String id)async{
    StockInvoiceCommands.identity(id);
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:'inventory.delete',payload:{'id':id},
      apply:(t)async{
        await LocalMasterCatalog.requireLocal(t,workspace);
        final rows=await t.query('inventory_items',where:'id = ?',whereArgs:[id]);
        if(rows.length!=1)throw StateError('Stock item missing');
        final family = await InventoryLocations.familyIds(t, id);
        for (final memberId in family) {
          await LocalReferenceGuards.check(t,memberId,{'inventoryItemId','finishedItemId','quickItemIds'});
          final mRows = await t.query('inventory_items', where: 'id = ?', whereArgs: [memberId]);
          if (mRows.isEmpty) continue;
          if (mRows.single['quantity'] != 0 || mRows.single['avgCost'] != 0 || await _hasDirectHistory(t, memberId)) {
            throw StateError('Stock item has balances or history');
          }
        }
        for (final memberId in family) {
          await t.delete('erp_state', where: 'stateKey = ?', whereArgs: ['${InventoryLocations.prefix}$memberId']);
          await t.delete('inventory_unit_settings', where: 'item_id = ?', whereArgs: [memberId]);
          await t.delete('inventory_items', where: 'id = ?', whereArgs: [memberId]);
        }
        return {'id':id};
      });
  }

  static const catalogDictionariesKey = 'catalog_dictionaries';

  static Future<Map<String, List<String>>> readCatalogDictionaries(DatabaseExecutor db) async {
    final rows = await db.query('erp_state', where: 'stateKey = ?', whereArgs: [catalogDictionariesKey]);
    if (rows.isEmpty) return {'units': <String>[], 'classifications': <String>[]};
    try {
      final parsed = jsonDecode(rows.single['payloadJson'] as String) as Map<String, dynamic>;
      final units = (parsed['units'] as List? ?? []).map((e) => e.toString().trim()).where((e) => e.isNotEmpty).toSet().toList();
      final classes = (parsed['classifications'] as List? ?? []).map((e) => e.toString().trim()).where((e) => e.isNotEmpty).toSet().toList();
      return {'units': units, 'classifications': classes};
    } catch (_) {
      return {'units': <String>[], 'classifications': <String>[]};
    }
  }

  Future<Map<String, List<String>>> saveCatalogDictionary(String workspace, String key, String kind, String rawValue) async {
    if (kind != 'unit' && kind != 'classification') {
      throw ArgumentError('Unsupported dictionary kind');
    }
    final maxLen = kind == 'unit' ? 32 : 80;
    final value = rawValue.trim();
    if (value.isEmpty || value.length > maxLen) {
      throw ArgumentError(kind == 'unit' ? 'Invalid unit' : 'Invalid classification');
    }
    final result = await local.commitOperation(
      workspaceId: workspace,
      operationId: key,
      operationType: 'catalog.dictionary.$kind',
      payload: {'kind': kind, 'value': value},
      apply: (t) async {
        await StockInvoiceCommands.workspace(t, workspace);
        final current = await readCatalogDictionaries(t);
        final listKey = kind == 'unit' ? 'units' : 'classifications';
        final list = current[listKey]!;
        if (!list.any((e) => e.toLowerCase() == value.toLowerCase())) {
          list.add(value);
        }
        await t.insert(
          'erp_state',
          {
            'stateKey': catalogDictionariesKey,
            'payloadJson': jsonEncode(current),
            'updatedAt': DateTime.now().toUtc().toIso8601String(),
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
        return current;
      },
    );
    return {
      'units': List<String>.from(result['units'] as List),
      'classifications': List<String>.from(result['classifications'] as List),
    };
  }

  Future<Map<String,dynamic>> importItems(String workspace,String key,List<dynamic> items,String mode)async{
    if(items.isEmpty||items.length>maxTabularImportRows||!['upsert','insert-only'].contains(mode))throw ArgumentError('Invalid import batch');
    final rows=items.map((r)=>Map<String,dynamic>.from(r as Map)).toList();
    return local.commitOperation(workspaceId:workspace,operationId:key,operationType:'inventory.import',
      payload:{'items':rows,'mode':mode},apply:(t)async{
        await StockInvoiceCommands.workspace(t,workspace);
        // Card imports have no warehouse or stock posting. Validate once in
        // memory and send one SQL batch across Android's platform channel.
        // Keep the same outer transaction/idempotency and existing-card rules.
        if(mode=='insert-only'&&rows.every((r)=>r['warehouseId']==null||r['warehouseId']=='')){
          final existing=await t.query('inventory_items',columns:['name','sku']);
          final allNames=existing.map((r)=>r['name']).toSet();
          final unbarcodedNames=existing.where((r)=>r['sku']==null||r['sku']=='').map((r)=>r['name']).toSet();
          final skus=existing.map((r)=>r['sku']).where((v)=>v!=null&&v!='').toSet();
          final batch=t.batch();var inserted=0,skipped=0;
          for(var i=0;i<rows.length;i++){
            final row=rows[i],name=LocalDocumentCommands.field(row,'name',120).trim(),sku=LocalDocumentCommands.field(row,'sku',64);
            if((sku.isNotEmpty&&skus.contains(sku))||(sku.isEmpty?allNames.contains(name):unbarcodedNames.contains(name))){skipped++;continue;}
            final id=StockInvoiceCommands.identity('item_${key}_$i'),values=newItemValues(id,row);
            batch.insert('inventory_items',values.item);
            batch.insert('inventory_unit_settings',{'item_id':id,'settings_json':jsonEncode(values.units)});
            allNames.add(name);if(sku.isNotEmpty){skus.add(sku);}else{unbarcodedNames.add(name);}inserted++;
          }
          await batch.commit(noResult:true);
          return {'inserted':inserted,'updated':0,'skipped':skipped,'total':rows.length};
        }
        var inserted=0,updated=0,skipped=0;
        final seen=<String>{};
        for(var i=0;i<rows.length;i++){
          final input=rows[i],wh=input['warehouseId']==null||input['warehouseId']==''?'':StockInvoiceCommands.identity(input['warehouseId']);
          final name=LocalDocumentCommands.field(input,'name',120).trim(),sku=LocalDocumentCommands.field(input,'sku',64);
          final matches=await t.query('inventory_items',where:'${wh.isEmpty?'':'warehouseId = ? AND '}(name = ? OR (sku <> ? AND sku = ?))',
            whereArgs:[if(wh.isNotEmpty)wh,name,'',sku]);
          if(matches.isNotEmpty&&mode=='insert-only'){skipped++;continue;}
          if(matches.length>1)throw StateError('Ambiguous stock identity');
          final identity=matches.isEmpty?'$wh|$name|$sku':matches.single['id'] as String;
          if(!seen.add(identity))throw StateError('Duplicate import row');
          if(matches.isEmpty){
            final id=StockInvoiceCommands.identity('item_${key}_$i');
            await insertItem(t,id,input);seen.add(id);inserted++;
          }else if(mode=='insert-only'){skipped++;}
          else{await editItem(t,matches.single['id'] as String,input);updated++;}
        }
        return {'inserted':inserted,'updated':updated,'skipped':skipped,'total':rows.length};
      });
  }

  Future<void> batchUpdate(String workspace,String key,List<dynamic> input)async{
    if(input.isEmpty||input.length>2000)throw ArgumentError('Invalid stock update batch');
    final rows=input.map((r)=>Map<String,dynamic>.from(r as Map)).toList();
    await local.commitOperation(workspaceId:workspace,operationId:key,operationType:'inventory.batch-update',
      payload:{'updates':rows},apply:(t)async{
        await StockInvoiceCommands.workspace(t,workspace);
        final seen=<String>{};
        for(final row in rows){
          final id=StockInvoiceCommands.identity(row['id']);
          if(!seen.add(id)||row['data'] is! Map<String,dynamic>)throw ArgumentError('Invalid or duplicate item update');
          final data=row['data'] as Map<String,dynamic>;
          if(data.keys.any((k)=>!['quantity','avgCost','sellingPrice','minThreshold','quantityUnverified'].contains(k)))
            throw ArgumentError('Unsupported batch field');
          await editItem(t,id,data);
        }
        return {'updated':rows.length};
      });
  }
}
