import 'stock_quantity_approval_state.dart';
import 'automatic_stock_baseline.dart';
import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'local_backup_restore.dart';
import 'legacy_stock_projection.dart';
import 'legacy_record_date.dart';
import 'native_financial_numbers.dart';
import 'stock_transfer_commands.dart';
import 'stock_adjustment_commands.dart';

/// Read model over immutable source lines and actual posted stock documents.
/// Archived movements never get replayed into the current approved balance.
class LocalInventoryReports {
  static String s(Object? value)=>value?.toString()??'';
  static num n(Object? value,[num fallback=0])=>LegacyStockProjection.number(value,fallback);
  static num round(num value,[int scale=100])=>(value*scale).round()/scale;
  static bool known(String c)=>c.isNotEmpty&&!c.startsWith('عملة غير معرّفة')&&c!='عملة 2';
  static bool selectedCurrency(String c)=>c.isNotEmpty&&!['الكل','جميع العملات'].contains(c);
  static num factor(Map<String,dynamic> product,Object? unit){
    final a=n(product['count2'],1),b=n(product['count3'],1);
    return unit==2?(a>0?a:1):unit==3?(a>0?a:1)*(b>0?b:1):1;
  }
  static String role(Map<String,dynamic> entry){
    final doc=entry['docType'],kind=entry['kind'],dir=entry['direction'];
    if([3,9].contains(doc))return 'buy';
    if([2,7].contains(doc))return 'sell';
    if(doc==4)return 'saleReturn';
    if(doc==5)return 'purchaseReturn';
    if(doc==null&&kind=='invoice')return dir=='credit'?'buy':'sell';
    if(doc==null&&kind=='return')return dir=='credit'?'saleReturn':'purchaseReturn';
    return '';
  }
  static bool positive(String role)=>['buy','saleReturn','transferIn','opening','openingStock','adjustmentIn'].contains(role);

  static Future<List<Map<String,dynamic>>> sourceRows(
      DatabaseExecutor db, String collection, String? reviewSha,
      {Set<String>? priceIds}) async {
    // Operational archives and isolated previews keep nested lines as JSON.
    // SQLite on older Android lacks JSON1. Filter candidates conservatively
    // and still compare the decoded identity, never a substring alone.
    final where = [if (reviewSha != null) 'sha = ?', 'collection = ?'];
    final args = [if (reviewSha != null) reviewSha, collection];
    if (priceIds != null) {
      if (reviewSha == null && collection == 'inventory') {
        where.add('record_id IN (${List.filled(priceIds.length, '?').join(',')})');
        args.addAll(priceIds);
      } else {
        final needles = [for (final id in priceIds)
          num.tryParse(id) == null ? jsonEncode(id) : id, r'\u'];
        where.add('(${List.filled(needles.length, 'instr(row_json, ?) > 0').join(' OR ')})');
        args.addAll(needles);
      }
    }
    final rows = await db.query(reviewSha == null ? 'legacy_operational_rows' : 'backup_review_rows',
        columns:['row_json'], where:where.join(' AND '), whereArgs:args,
        orderBy:reviewSha == null ? 'rowid' : 'ordinal');
    return rows.map((r)=>LocalBackupRestore.object(jsonDecode(r['row_json'] as String))).toList();
  }

  static Future<List<Map<String,Object?>>> _priceRows(
      DatabaseExecutor db, List<String> items) async {
    final rows = <Map<String,Object?>>[];
    // Keep below legacy SQLite's bind limit. The stock_posting_item index
    // selects lines before fetching their headers by primary key.
    for (var start = 0; start < items.length; start += 400) {
      final batch = items.skip(start).take(400).toList();
      rows.addAll(await db.rawQuery('''
        SELECT l.rowid AS ordinal,l.id,l.document_id,l.item_id,l.quantity,l.line_json,d.document_json
        FROM stock_posting_lines l JOIN stock_posting_documents d ON d.id=l.document_id
        WHERE l.item_id IN (${List.filled(batch.length, '?').join(',')})
        ORDER BY l.rowid
      ''', batch));
    }
    if (items.length > 400) {
      rows.sort((a,b) => (a['ordinal'] as int).compareTo(b['ordinal'] as int));
    }
    return rows;
  }

  static Future<Map<String,dynamic>> evidence(DatabaseExecutor db,Map<String,dynamic> snapshot) =>
      _evidence(db, snapshot);

  static Future<Map<String,dynamic>> _evidence(DatabaseExecutor db,Map<String,dynamic> snapshot,
      {({String itemId, String sourceId, String currency})? price}) async {
    final review=await db.query('backup_review_active',limit:1);
    final sha=review.isEmpty?null:review.single['sha'] as String;
    final inventory=(snapshot['inventory'] as List).cast<Map<String,dynamic>>();
    final priceIds = price == null ? null : {price.itemId, price.sourceId};
    final live={for(final p in inventory)
      if(price==null||p['id']==price.itemId||p['id']==price.sourceId||p['legacySourceItemId']==price.sourceId||p['catalogSourceItemId']==price.sourceId)
        s(p['id']):p};
    final warehouses={for(final w in (snapshot['warehouses'] as List).cast<Map<String,dynamic>>())s(w['id']):s(w['name'])};
    final pricedRows = price == null || sha != null ? null : await _priceRows(db, live.keys.toList());
    final documentIds = pricedRows?.map((r) => r['document_id']).toSet();
    final entries={for(final e in (snapshot['ledger'] as List).cast<Map<String,dynamic>>())
      if(price==null||(s(e['currency'])==price.currency&&documentIds?.contains(e['id'])==true))
        s(e['id']):e};
    final archivedEntries=await sourceRows(db,'ledger',sha,priceIds:priceIds);
    final needHistory=price==null||archivedEntries.isNotEmpty;
    final sourceProducts=needHistory ? await sourceRows(db,'inventory',sha,priceIds:priceIds) : <Map<String,dynamic>>[];
    final source={for(final p in sourceProducts)s(p['id']):p};
    final valued=sha==null&&needHistory?<Map<String,Object?>>[...await db.query('legacy_stock_openings'),...(await AutomaticStockBaseline.read(db)).values]: <Map<String,Object?>>[];
    final quantities=sha==null&&needHistory?await StockQuantityApprovalState.read(db):<String,Map<String,dynamic>>{};
    // A later valuation must not create a second quantity cutover.
    final openings=<Map<String,Object?>>[...valued.where((o)=>!quantities.containsKey(o['item_id'])),...quantities.values];
    final byOpening={for(final o in openings) "${o['source_item_id']}|${o['warehouse_id']}":s(o['item_id'])};
    String locationItem(String id,String wh)=>byOpening['$id|$wh']??id;
    final result=<Map<String,dynamic>>[];
    var missingLines=0;
    String lastSourceDate='';
    for(final e in archivedEntries){
      if (price != null && s(e['currency']) != price.currency) continue;
      final id=s(e['id']),actual=entries[id]??e;
      final date=s(e['entryDate']);
      if(date.compareTo(lastSourceDate)>0)lastSourceDate=date;
      if(e['deleted']==true||e['postingStatus']=='draft')continue;
      final kind=role(e);if(kind.isEmpty)continue;
      final sourceLines=LocalBackupRestore.rows(e['lines']??[]);
      for(var lineIndex=0;lineIndex<sourceLines.length;lineIndex++){
        final l=sourceLines[lineIndex];
        if(l['lineKind']=='free' || priceIds != null && !priceIds.contains(s(l['inventoryItemId'])))continue;
        final item=s(l['inventoryItemId']),p=source[item]??live[item];
        if(p==null){missingLines++;continue;}
        final wh=s(l['warehouseId']).isNotEmpty?s(l['warehouseId']):
          s(e['warehouseId']).isNotEmpty?s(e['warehouseId']):s(p['warehouseId']);
        if(!warehouses.containsKey(wh)){missingLines++;continue;}
        final location=locationItem(item,wh);
        if(!live.containsKey(location)){missingLines++;continue;}
        final unit=n(l['unitNum'],1),quantity=n(l['quantity']),bonus=n(l['bonus']);
        final base=quantity*factor(p,unit)+bonus;
        if(base<0||!base.isFinite){missingLines++;continue;}
        final c=s(e['currency']);
        final cost=l['unitCostAtSale'];
        result.add({'movementId':jsonEncode(['legacy-invoice',id,l['legacyId'],lineIndex]),
          'itemId':location,'sourceItemId':item,'source':'invoice','historical':true,
          'role':kind,'refId':id,'entryNumber':n(e['entryNumber']),'date':date,
          'label':s(e['typeLabel']),'accountName':s(e['accountName']),'warehouseId':wh,
          'warehouseName':warehouses[wh],'quantity':quantity,'unit':s(l['unit']).isEmpty?s(p['unit']):s(l['unit']),
          'unitNum':unit,'baseQuantity':base,'effectQty':positive(kind)?base:-base,
          'price':n(l['price']),'total':n(l['total']),'bonus':bonus,'currency':c,
          'documentNumber':s(e['documentNumber']),'details':s(l['details']).isEmpty?s(e['details']):s(l['details']),
          'docType':e['docType'],'kind':e['kind'],
          'financial':known(c)&&(sha!=null||['posted','reversed'].contains(actual['postingStatus'])),
          if(cost is num&&cost.isFinite&&cost>=0)'recordedCost':cost*base});
      }
    }
    if(sha==null){
      final docs={if (pricedRows == null) for(final row in await db.query('stock_posting_documents'))
        s(row['id']):LocalBackupRestore.object(jsonDecode(row['document_json'] as String))};
      final postedRows = pricedRows ?? await db.query('stock_posting_lines',orderBy:'rowid');
      for(final row in postedRows){
        final id=s(row['document_id']),e=entries[id];
        if(e==null||e['deleted']==true||!['posted','reversed'].contains(e['postingStatus']))continue;
        final d=pricedRows == null ? docs[id] : LocalBackupRestore.object(jsonDecode(row['document_json'] as String));
        if(d==null)continue;
        final item=s(row['item_id']),p=live[item];if(p==null){missingLines++;continue;}
        final l=LocalBackupRestore.object(jsonDecode(row['line_json'] as String));
        final sale=d['sale']==true,returned=e['kind']=='return';
        final k=returned?(sale?'saleReturn':'purchaseReturn'):(sale?'sell':'buy');
        final wh=s(e['warehouseId']),base=n(row['quantity']),c=s(e['currency']);
        final beforeVal=row['before_value'],afterVal=row['after_value'];
        final int? signedValMinor=(beforeVal is num&&afterVal is num)
            ?(afterVal.round()-beforeVal.round())
            :(l['cost_minor'] is num?(positive(k)?1:-1)*(l['cost_minor'] as num).round():null);
        result.add({'movementId':jsonEncode(['posted-invoice',id,row['id']]),
          'itemId':item,'sourceItemId':s(p['legacySourceItemId']).isNotEmpty?s(p['legacySourceItemId']):s(p['catalogSourceItemId']).isNotEmpty?s(p['catalogSourceItemId']):item,
          'source':'invoice','historical':false,'role':k,'refId':id,'entryNumber':n(e['entryNumber']),
          'date':s(e['entryDate']),'label':s(e['typeLabel']),'accountName':s(e['accountName']),
          'warehouseId':wh,'warehouseName':warehouses[wh]??wh,'quantity':n(l['sold_quantity'],base),
          'unit':s(l['unit']),'unitNum':n(l['unit_num'],1),'baseQuantity':base,'effectQty':positive(k)?base:-base,
          'price':n(l['price_minor'])/100,'total':n(l['net_minor'])/100,'currency':c,
          'documentNumber':s(e['documentNumber']),'details':s(e['details']),'kind':e['kind'],
          'financial':known(c),'recordedCost':n(l['cost_minor'])/100,
          if(signedValMinor!=null)'signedValueMinor':signedValMinor});
      }
    }
    if (price != null) return {'events': result};
    final headers=await sourceRows(db,'source_store_trans',sha),lines=await sourceRows(db,'source_trans_details',sha);
    final byHeader={for(final h in headers)s(h['id']):h};
    final incompleteTransferHistory=inventory.any((p)=>p['legacyHistoryIncludesTransfers']==false);
    final rawProducts={for(final p in sourceProducts)s(p['legacyId']??s(p['id']).replaceFirst('legacy-prod-','')):p};
    final rawWarehouses={for(final w in warehouses.keys)w.replaceFirst('legacy-wh-',''):w};
    final unresolved=<String,Map<String,dynamic>>{};
    for(final h in headers){
      final id=s(h['id']),normalized=h['normalizedRefs']==true;
      final from=normalized?s(h['store_id1']):rawWarehouses[s(h['store_id1'])]??'';
      final to=normalized?s(h['store_id2']):rawWarehouses[s(h['store_id2'])]??'';
      if(!warehouses.containsKey(from)||!warehouses.containsKey(to)){
        unresolved[id]={'id':int.tryParse(id)??0,'transferDate':LegacyRecordDate.read(h),'transferType':n(h['type'],1),
          'rawFromStoreId':int.tryParse(s(h['store_id1'])),'rawToStoreId':int.tryParse(s(h['store_id2'])),
          'details':s(h['details']),'linesCount':0};
      }
    }
    for(var lineIndex=0;lineIndex<lines.length;lineIndex++){
      final l=lines[lineIndex];
      final hid=s(l['bill_id']),h=byHeader[hid],normalized=l['normalizedRefs']==true;
      final p=(normalized?source:rawProducts)[s(l['prod_id'])];
      if(h==null||p==null){missingLines++;continue;}
      final from=normalized?s(h['store_id1']):rawWarehouses[s(h['store_id1'])]??'';
      final to=normalized?s(h['store_id2']):rawWarehouses[s(h['store_id2'])]??'';
      if(!warehouses.containsKey(from)||!warehouses.containsKey(to)){
        if(unresolved[hid]!=null)unresolved[hid]!['linesCount']=n(unresolved[hid]!['linesCount'])+1;
        continue;
      }
      final qty=n(l['amount']),unit=n(l['unitnum'],1),base=qty*factor(p,unit);
      if(!base.isFinite||base<0){missingLines++;continue;}
      final date=LegacyRecordDate.read(h);
      final transferKey=jsonEncode([hid,l['id']??lineIndex]);
      if(date.compareTo(lastSourceDate)>0)lastSourceDate=date;
      for(final wh in [from,to]){
        final item=locationItem(s(p['id']),wh);
        if(!live.containsKey(item))continue;
        final k=wh==from?'transferOut':'transferIn';
        // A same-warehouse source record has no net effect.
        if(from==to)continue;
        result.add({'movementId':jsonEncode(['transfer',transferKey,wh]),
          'itemId':item,'sourceItemId':s(p['id']),'source':'transfer','historical':true,
          'role':k,'refId':'tx-$hid','transferLineKey':transferKey,'date':date,'label':wh==from?'تحويل صادر':'تحويل وارد',
          'accountName':"${warehouses[from]} ← ${warehouses[to]}",'warehouseId':wh,'warehouseName':warehouses[wh],
          'fromWarehouseId':from,'toWarehouseId':to,'quantity':qty,'unit':s(l['unit']),
          'unitNum':unit,'baseQuantity':base,'effectQty':positive(k)?base:-base,
          'price':0,'total':0,'currency':s(p['currencyCode']),'details':s(h['details']),'financial':false});
      }
    }
    // Opening movements are a balance cutover, not purchases or revenue.
    for(final o in openings){
      final item=s(o['item_id']),p=live[item];if(p==null)continue;
      final q=n(o['quantity']);
      final openValMinor=o['value_minor'];
      result.add({'movementId':jsonEncode(['opening',item,o['warehouse_id']]),
        'itemId':item,'sourceItemId':s(o['source_item_id']),'source':'opening','historical':false,
        'role':'opening','refId':s(o['ledger_id']),'date':s(o['entry_date']),'warehouseId':s(o['warehouse_id']),
        'baseQuantity':q,'effectQty':q,'currency':s(p['currencyCode']),'financial':false,
        if(openValMinor is num)'signedValueMinor':openValMinor.round()});
    }
    if(sha==null&&price==null){
      for(final tx in await StockTransferCommands.listTransfers(db)){
        final txId=s(tx['id']),from=s(tx['fromWarehouseId']),to=s(tx['toWarehouseId']),date=s(tx['transferDate']);
        final txLines=LocalBackupRestore.rows(tx['lines']??[]);
        for(var lineIndex=0;lineIndex<txLines.length;lineIndex++){
          final l=txLines[lineIndex];
          final srcId=s(l['sourceItemId']),dstId=s(l['destinationItemId']),masterId=s(l['inventoryItemId']);
          final base=n(l['postedBaseUnits'],n(l['quantity'])),qty=n(l['quantity'],base),unitNum=n(l['unitNum'],1);
          final costMinor=n(l['postedCostMinor']),cur=s(l['currency']).isEmpty?'ريال':s(l['currency']);
          final key=jsonEncode(['native-tx',txId,lineIndex]);
          if(live.containsKey(srcId)){
            result.add({'movementId':jsonEncode(['native-transfer',txId,lineIndex,from]),
              'itemId':srcId,'sourceItemId':masterId,'source':'transfer','historical':false,
              'role':'transferOut','refId':'tx-$txId','transferLineKey':key,'date':date,'label':'تحويل صادر',
              'accountName':'${warehouses[from]??from} ← ${warehouses[to]??to}','warehouseId':from,'warehouseName':warehouses[from]??from,
              'fromWarehouseId':from,'toWarehouseId':to,'quantity':qty,'unit':s(l['unit']),
              'unitNum':unitNum,'baseQuantity':base,'effectQty':-base,'price':0,'total':0,'currency':cur,
              'details':s(tx['details']),'financial':false,'recordedCost':costMinor/100,
              if(l['postedCostMinor'] is num)'signedValueMinor':-costMinor.round()});
          }
          if(live.containsKey(dstId)){
            result.add({'movementId':jsonEncode(['native-transfer',txId,lineIndex,to]),
              'itemId':dstId,'sourceItemId':masterId,'source':'transfer','historical':false,
              'role':'transferIn','refId':'tx-$txId','transferLineKey':key,'date':date,'label':'تحويل وارد',
              'accountName':'${warehouses[from]??from} ← ${warehouses[to]??to}','warehouseId':to,'warehouseName':warehouses[to]??to,
              'fromWarehouseId':from,'toWarehouseId':to,'quantity':qty,'unit':s(l['unit']),
              'unitNum':unitNum,'baseQuantity':base,'effectQty':base,'price':0,'total':0,'currency':cur,
              'details':s(tx['details']),'financial':false,'recordedCost':costMinor/100,
              if(l['postedCostMinor'] is num)'signedValueMinor':costMinor.round()});
          }
        }
      }
      for(final adj in await StockAdjustmentCommands.listAdjustments(db)){
        final rowId=s(adj['warehouseRowId']);
        if(!live.containsKey(rowId))continue;
        final opKind=s(adj['operationKind']),effect=n(adj['effectQty']),base=n(adj['baseQuantity'],effect.abs());
        final r=opKind=='opening-stock'?'openingStock':(effect>=0?'adjustmentIn':'adjustmentOut');
        final label=opKind=='opening-stock'?'رصيد افتتاحي مخزني':opKind=='reconciliation'?'تسوية جرد فعلي':'تسوية مخزنية';
        final adjDeltaMinor=adj['deltaValueMinor'];
        result.add({'movementId':jsonEncode(['native-adjustment',adj['id']]),
          'itemId':rowId,'sourceItemId':s(adj['itemId']),'source':opKind,'historical':false,
          'role':r,'refId':s(adj['id']),'date':s(adj['entryDate']),'label':label,
          'accountName':warehouses[s(adj['warehouseId'])]??s(adj['warehouseName']),
          'warehouseId':s(adj['warehouseId']),'warehouseName':warehouses[s(adj['warehouseId'])]??s(adj['warehouseName']),
          'quantity':base,'unit':s(adj['unit']),'unitNum':n(adj['unitNum'],1),'baseQuantity':base,'effectQty':effect,
          'price':0,'total':0,'currency':s(adj['currency']),'details':s(adj['details']),'financial':false,
          if(adjDeltaMinor is num)'signedValueMinor':adjDeltaMinor.round()});
      }
    }
    return {'events':result,'openings':openings,'unresolved':unresolved.values.toList(),
      'missingLines':missingLines,'lastSourceDate':lastSourceDate,'incompleteTransferHistory':incompleteTransferHistory};
  }

  static Future<Map<String,dynamic>> priceStats(DatabaseExecutor db,Map<String,dynamic> snapshot,String itemId)async{
    final inventory=(snapshot['inventory'] as List).cast<Map<String,dynamic>>();
    final item=inventory.firstWhere((p)=>p['id']==itemId);
    final sourceId=s(item['legacySourceItemId']).isEmpty?itemId:s(item['legacySourceItemId']);
    final c=s(item['currencyCode']).isEmpty?'ريال':s(item['currencyCode']);
    final data=await _evidence(db,snapshot,price:(itemId:itemId,sourceId:sourceId,currency:c));
    final lines=(data['events'] as List).cast<Map<String,dynamic>>().where((e)=>
      e['source']=='invoice'&&(e['itemId']==itemId||e['sourceItemId']==sourceId)&&e['currency']==c).toList()
      ..sort((a,b){final d=s(b['date']).compareTo(s(a['date']));return d!=0?d:n(b['entryNumber']).compareTo(n(a['entryNumber']));});
    final values=lines.map((l)=>n(l['price'])).where((v)=>v>0).toList();
    final purchases=lines.where((l)=>l['role']=='buy'&&n(l['price'])>0&&n(l['quantity'])>0&&n(l['baseQuantity'])>0).toList();
    final lastPurchase=purchases.isEmpty?null:purchases.first;
    final purchasePrice=lastPurchase==null?0:round(n(lastPurchase['price'])*n(lastPurchase['quantity'])/n(lastPurchase['baseQuantity']));
    if(values.isEmpty)return {'minPrice':0,'maxPrice':0,'lastPrice':0,'txCount':lines.length,'lastPurchasePrice':0};
    return {'minPrice':values.reduce((a,b)=>a<b?a:b),'maxPrice':values.reduce((a,b)=>a>b?a:b),
      'lastPrice':values.first,'txCount':lines.length,'lastPurchasePrice':purchasePrice};
  }

  static Future<Map<String,dynamic>> report(DatabaseExecutor db,Map<String,dynamic> snapshot,Map<String,dynamic> options)async{
    int pageInteger(String key,int fallback,int min,int max){
      final value=options[key];
      if(value==null)return fallback;
      if(value is! int||value<min||value>max)throw ArgumentError('Invalid movement pagination');
      return value;
    }
    final movementOffset=pageInteger('movementOffset',0,0,2147483647);
    final movementLimit=pageInteger('movementLimit',100,1,300);
    final data=await evidence(db,snapshot);
    final all=(data['events'] as List).cast<Map<String,dynamic>>();
    final items=(snapshot['inventory'] as List).cast<Map<String,dynamic>>();
    final warehouses=(snapshot['warehouses'] as List).cast<Map<String,dynamic>>();
    final from=s(options['fromDate']),to=s(options['toDate']),scope=s(options['warehouseId']),itemId=s(options['itemId']),currency=s(options['currency']);
    final basis=['avg','cost','last'].contains(options['profitBasis'])?s(options['profitBasis']):'avg';
    final filteredCurrency=selectedCurrency(currency);
    bool period(Map<String,dynamic> e)=> (from.isEmpty||s(e['date']).compareTo(from)>=0)&&
      (to.isEmpty||s(e['date']).isNotEmpty&&s(e['date']).compareTo(to)<=0);
    bool scoped(Map<String,dynamic> e)=>scope.isEmpty||e['warehouseId']==scope;
    final byItem=<String,List<Map<String,dynamic>>>{};
    for(final e in all){byItem.putIfAbsent(s(e['itemId']),()=>[]).add(e);}
    final openingDates={for(final o in (data['openings'] as List).cast<Map<String,Object?>>())s(o['item_id']):s(o['entry_date'])};
    final rows=<Map<String,dynamic>>[],warehouseStocks=<Map<String,dynamic>>[],movements=<Map<String,dynamic>>[];
    final totals=<String,Map<String,dynamic>>{};
    final histTotals=<String,Map<String,dynamic>>{};
    final histTotalsMinor=<String,BigInt?>{};
    Map<String,dynamic> bucket(String c)=>totals.putIfAbsent(c,()=>{'currency':c,
      'totalSales':0,'totalPurchases':0,'totalProfit':0,'totalRemainingValue':0,'totalRemainingQty':0,'activeItemsCount':0});
    Map<String,dynamic> histBucket(String c)=>histTotals.putIfAbsent(c,(){
      histTotalsMinor.putIfAbsent(c,()=>BigInt.zero);
      return {'currency':c,'costAvailability':'verified','remainingValue':0,'remainingValueMinor':0,
        'verifiedItemsCount':0,'unavailableItemsCount':0};
    });
    String dateDay(String raw)=>raw.length>=10?raw.substring(0,10):raw;
    final toDay=dateDay(to);
    var mixed=0,estimates=0,unknownValue=0,histVerifiedCount=0,histUnavailableCount=0;
    num sum(Iterable<Map<String,dynamic>> rows,String key)=>rows.fold<num>(0,(a,b)=>a+n(b[key]));
    for(final item in items){
      final id=s(item['id']),wh=s(item['warehouseId']),c=s(item['currencyCode']).isEmpty?'ريال':s(item['currencyCode']);
      if(itemId.isNotEmpty&&id!=itemId&&s(item['catalogSourceItemId'])!=itemId)continue;
      final events=byItem[id]??<Map<String,dynamic>>[];
      final scopeEvents=events.where(scoped).toList();
      if(scope.isNotEmpty&&scope!=wh&&scopeEvents.isEmpty)continue;
      final relevant=scopeEvents.where((e)=>e['role']!='opening'&&period(e)&&(!filteredCurrency||e['currency']==currency)).toList();
      final rowCurrency=filteredCurrency?currency:c;
      final money=relevant.where((e)=>e['financial']==true&&e['currency']==rowCurrency);
      num netRole(Iterable<Map<String,dynamic>> list,String role,String field)=>sum(list.where((e)=>e['role']==role),field);
      final buys=netRole(relevant,'buy','baseQuantity')-netRole(relevant,'purchaseReturn','baseQuantity');
      final sells=netRole(relevant,'sell','baseQuantity')-netRole(relevant,'saleReturn','baseQuantity');
      final buyValue=netRole(money,'buy','total')-netRole(money,'purchaseReturn','total');
      final sellValue=netRole(money,'sell','total')-netRole(money,'saleReturn','total');
      final txIn=netRole(relevant,'transferIn','baseQuantity'),txOut=netRole(relevant,'transferOut','baseQuantity');
      final catalogCost=n(item['avgCost']),referenceCost=rowCurrency==c?n(item['catalogReferenceCost'],n(item['legacyCatalogCost'],catalogCost)):0;
      final historicBuys=events.where((e)=>e['role']=='buy'&&e['financial']==true&&e['currency']==rowCurrency).toList()
        ..sort((a,b){final d=s(b['date']).compareTo(s(a['date']));return d!=0?d:n(b['entryNumber']).compareTo(n(a['entryNumber']));});
      final purchased=sum(historicBuys,'baseQuantity'),paid=sum(historicBuys,'total');
      final fallback=referenceCost>0?referenceCost:purchased>0?paid/purchased:0;
      final avg=rowCurrency==c&&catalogCost>0&&item['quantityUnverified']!=true?catalogCost:
        buys>0&&buyValue>0?buyValue/buys:purchased>0?paid/purchased:fallback;
      final last=historicBuys.isEmpty?avg:n(historicBuys.first['baseQuantity'])>0?
        n(historicBuys.first['total'])/n(historicBuys.first['baseQuantity']):avg;
      final unitCost=basis=='cost'?fallback:basis=='last'?last:avg;
      final openingDate=openingDates[id]??'';
      final sourceBaseline=openingDate.isEmpty&&events.any((e)=>e['historical']==true)&&item['quantityUnverified']!=true;
      final historicalOnly=item['quantityUnverified']==true||(scope.isNotEmpty&&scope!=wh)||
        (to.isNotEmpty&&openingDate.isNotEmpty&&to.compareTo(openingDate)<0)||
        (sourceBaseline&&to.isNotEmpty&&to.compareTo(s(data['lastSourceDate']))<0);
      final balanceEvents=scopeEvents.where((e)=>historicalOnly?e['historical']==true:e['historical']!=true).toList();
      final current=n(item['quantity']);
      final endEvents=balanceEvents.where((e)=>to.isEmpty||s(e['date']).compareTo(to)<=0);
      final available=historicalOnly?sum(endEvents,'effectQty'):
        (scope.isEmpty||scope==wh?current:0)-sum(balanceEvents.where((e)=>to.isNotEmpty&&s(e['date']).compareTo(to)>0),'effectQty');
      final periodNet=sum(endEvents.where((e)=>from.isEmpty||s(e['date']).compareTo(from)>=0),'effectQty');
      final openingQty=available-periodNet;
      final costPending=item['costUnverified']==true;
      final valuedPurchases=endEvents.where((e)=>e['historical']!=true&&e['financial']==true&&e['currency']==rowCurrency);
      final purchaseValue=round(netRole(valuedPurchases,'buy','total')-netRole(valuedPurchases,'purchaseReturn','total'));
      final value=historicalOnly||rowCurrency!=c?0:costPending?purchaseValue:
          NativeReportDecimal.fromMinorBigInt((NativeReportDecimal.fromNumber(available) *
              NativeReportDecimal.fromNumber(catalogCost)).roundHalfUpMinorBigInt()).toDouble();
      // A comparison estimate is not an approved balance. Keep remainingValue
      // unchanged for financial consumers and never write an opening here.
      final purchases=events.where((e)=>e['financial']==true&&e['currency']==rowCurrency);
      num netPurchases(Iterable<Map<String,dynamic>> es,String field)=>
        netRole(es,'buy',field)-netRole(es,'purchaseReturn',field);
      final periodPurchases=purchases.where(period);
      final globalQty=netPurchases(periodPurchases,'baseQuantity');
      final allQty=netPurchases(purchases,'baseQuantity');
      final referenceFallback=referenceCost>0?referenceCost:globalQty>0?
        netPurchases(periodPurchases,'total')/globalQty:allQty>0?netPurchases(purchases,'total')/allQty:0;
      final estimateAverage=buys>0&&buyValue/buys>=0?buyValue/buys:referenceFallback;
      final pricedBuys=historicBuys.where((e)=>n(e['price'])>0).toList();
      final estimateLast=pricedBuys.isEmpty?estimateAverage:
        n(pricedBuys.first['price'])/factor(item,n(pricedBuys.first['unitNum'],1));
      final estimateCost=basis=='cost'?referenceFallback:basis=='last'?estimateLast:estimateAverage;
      final estimatedValue=(historicalOnly||costPending)&&known(rowCurrency)&&rowCurrency==c&&
        (available==0||estimateCost>0)?round(available*estimateCost):null;
      if(historicalOnly)estimates++;
      final otherCurrencies=relevant.where((e)=>e['financial']==true&&e['currency']!=rowCurrency);
      if(otherCurrencies.isNotEmpty)mixed++;
      unknownValue+=relevant.where((e)=>e['source']=='invoice'&&e['financial']!=true).length;
      num costFor(Map<String,dynamic> e){
        if(e['recordedCost']!=null&&basis=='avg')return n(e['recordedCost']);
        return n(e['baseQuantity'])*unitCost;
      }
      final profit=money.where((e)=>['sell','saleReturn'].contains(e['role'])&&(rowCurrency==c||unitCost>0||e['recordedCost']!=null)).fold<num>(0,(acc,e)=>
        acc+(e['role']=='sell'?1:-1)*(n(e['total'])-costFor(e)));
      String? histReason = historicalOnly
          ? 'unverified_quantity'
          : costPending
              ? 'cost_pending'
              : !known(rowCurrency)
                  ? 'unknown_currency'
                  : (rowCurrency != c ? 'currency_mismatch' : null);
      BigInt? histRemainingMinor;
      if (histReason == null) {
        if (balanceEvents.isEmpty) {
          if (current == 0 && available == 0) {
            histRemainingMinor = BigInt.zero;
          } else if (to.isNotEmpty) {
            histReason = 'unproven_dated_opening';
          } else {
            histRemainingMinor = (NativeReportDecimal.fromNumber(available) *
                NativeReportDecimal.fromNumber(catalogCost)).roundHalfUpMinorBigInt();
          }
        } else {
          var allQtyDec = NativeReportDecimal.zero;
          var datedQtyDec = NativeReportDecimal.zero;
          var allValMinor = BigInt.zero;
          var datedValMinor = BigInt.zero;
          var provenanceOk = true;
          for (final ev in balanceEvents) {
            final evMinor = ev['signedValueMinor'];
            final evQty = n(ev['effectQty'], double.nan);
            if (evMinor is! int || !evQty.isFinite) {
              provenanceOk = false;
              break;
            }
            final qDec = NativeReportDecimal.fromNumber(evQty);
            final vMinor = BigInt.from(evMinor);
            allQtyDec = allQtyDec + qDec;
            allValMinor += vMinor;
            if (toDay.isEmpty || dateDay(s(ev['date'])).compareTo(toDay) <= 0) {
              datedQtyDec = datedQtyDec + qDec;
              datedValMinor += vMinor;
            }
          }
          final expectedCurrentQty = (scope.isEmpty || scope == wh)
              ? NativeReportDecimal.fromNumber(current)
              : NativeReportDecimal.zero;
          if (!provenanceOk) {
            histReason = 'missing_source_cost_provenance';
          } else if ((allQtyDec - expectedCurrentQty).toExactString() != '0') {
            histReason = 'unreconciled_opening_provenance';
          } else if (datedQtyDec.isNegative || datedValMinor < BigInt.zero ||
              (datedQtyDec.toExactString() == '0' && datedValMinor != BigInt.zero)) {
            histReason = 'invalid_dated_balance';
          } else {
            histRemainingMinor = toDay.isEmpty ? allValMinor : datedValMinor;
          }
        }
      }
      final bool histVerified = histReason == null && histRemainingMinor != null;
      final num? histRemainingValue = histVerified
          ? NativeReportDecimal.fromMinorBigInt(histRemainingMinor).toDouble()
          : null;
      if (histVerified) {
        histVerifiedCount++;
        final hb = histBucket(rowCurrency);
        hb['verifiedItemsCount'] = (hb['verifiedItemsCount'] as int) + 1;
        final curMinor = histTotalsMinor[rowCurrency];
        if (hb['costAvailability'] == 'verified' && curMinor != null) {
          final nextMinor = curMinor + histRemainingMinor;
          histTotalsMinor[rowCurrency] = nextMinor;
          hb['remainingValueMinor'] = nextMinor.toInt();
          hb['remainingValue'] = NativeReportDecimal.fromMinorBigInt(nextMinor).toDouble();
        }
      } else {
        histUnavailableCount++;
        final bucketKey = known(rowCurrency) ? rowCurrency : c;
        final hb = histBucket(bucketKey);
        hb['unavailableItemsCount'] = (hb['unavailableItemsCount'] as int) + 1;
        hb['costAvailability'] = 'unavailable';
        histTotalsMinor[bucketKey] = null;
        hb['remainingValueMinor'] = null;
        hb['remainingValue'] = null;
      }
      rows.add({'id':id,'code':item['legacyId'],'name':item['name'],'sku':s(item['sku']),'unit':s(item['unit']),
        'unit2':s(item['unit2']),'count2':item['count2'],'warehouseId':wh,'currencyCode':rowCurrency,
        'expiryDate':item['expiryDate'],'openingQty':round(openingQty,1000),'periodNetQty':round(periodNet,1000),
        'buyQty':round(buys,1000),'sellQty':round(sells,1000),'transferInQty':round(txIn,1000),'transferOutQty':round(txOut,1000),
        'buyTotal':round(buyValue),'sellTotal':round(sellValue),'availableQty':round(available,1000),
        'unitCost':round(unitCost),'remainingValue':value,'profit':round(profit),'avgCost':catalogCost,
        if(estimatedValue!=null)'estimatedRemainingValue':estimatedValue,
        'historicalCostAvailability':histVerified?'verified':'unavailable',
        'historicalRemainingValue':histRemainingValue,
        'historicalRemainingValueMinor':histVerified?histRemainingMinor.toInt():null,
        'historicalCostReason':histReason,
        'sellingPrice':item['sellingPrice'],'catalogQuantity':current,'quantityUnverified':historicalOnly,'costUnverified':costPending,
        if(costPending)'unvaluedOpeningQuantity':item['unvaluedOpeningQuantity'],
        'hasMovement':relevant.isNotEmpty,'balanceBasis':historicalOnly?'historical':'operational'});
      // Keep money in its own currency. The row shows one currency, while
      // report totals include each movement currency separately.
      final financial=relevant.where((e)=>e['financial']==true&&known(s(e['currency'])));
      for(final cur in financial.map((e)=>s(e['currency'])).toSet()){
        final b=bucket(cur),inCurrency=financial.where((e)=>e['currency']==cur);
        b['totalSales']=n(b['totalSales'])+netRole(inCurrency,'sell','total')-netRole(inCurrency,'saleReturn','total');
        b['totalPurchases']=n(b['totalPurchases'])+netRole(inCurrency,'buy','total')-netRole(inCurrency,'purchaseReturn','total');
        // A foreign-currency movement without a matching cost valuation is
        // not assigned a fictitious exchange rate or profit.
        if(cur==rowCurrency)b['totalProfit']=n(b['totalProfit'])+profit;
        b['activeItemsCount']=n(b['activeItemsCount'])+1;
      }
      if(!historicalOnly&&known(c)&&(!filteredCurrency||currency==c)){
        final b=bucket(c);b['totalRemainingValue']=n(b['totalRemainingValue'])+value;
        b['totalRemainingQty']=n(b['totalRemainingQty'])+available;
      }
      for(final w in scopeEvents.map((e)=>s(e['warehouseId'])).toSet()){
        final movement=relevant.where((e)=>e['warehouseId']==w);
        warehouseStocks.add({'inventoryItemId':id,'warehouseId':w,
          'warehouseName':warehouses.firstWhere((r)=>r['id']==w,orElse:()=>{'name':w})['name'],
          'purchasesQty':netRole(movement,'buy','baseQuantity'),'salesQty':netRole(movement,'sell','baseQuantity'),
          'salesReturnQty':netRole(movement,'saleReturn','baseQuantity'),'purchaseReturnQty':netRole(movement,'purchaseReturn','baseQuantity'),
          'transferInQty':netRole(movement,'transferIn','baseQuantity'),'transferOutQty':netRole(movement,'transferOut','baseQuantity'),
          'netComputedQty':sum(movement,'effectQty')});
      }
      if(itemId.isNotEmpty){
        final transfers=<String,Map<String,dynamic>>{};
        for(final e in relevant){
          final row=<String,dynamic>{...e}..remove('financial')..remove('recordedCost')..remove('signedValueMinor');
          if(scope.isEmpty&&row['transferLineKey']!=null){
            final key=s(row['transferLineKey']);
            row['movementId']=jsonEncode(['transfer',key]);
            final prior=transfers[key];
            if(prior!=null){prior['effectQty']=n(prior['effectQty'])+n(row['effectQty']);prior['label']='تحويل بين المخازن';prior['warehouseName']=row['accountName'];continue;}
            transfers[key]=row;
          }
          movements.add(row);
        }
      }
    }
    movements.sort((a,b){
      final date=s(b['date']).compareTo(s(a['date']));
      if(date!=0)return date;
      final entry=n(b['entryNumber']).compareTo(n(a['entryNumber']));
      return entry!=0?entry:s(a['movementId']).compareTo(s(b['movementId']));
    });
    final movementPage=movements.skip(movementOffset).take(movementLimit).toList();
    final nextOffset=movementOffset+movementPage.length;
    final hasMore=nextOffset<movements.length;
    final buckets=totals.values.map((b)=><String,dynamic>{...b,
      for(final k in ['totalSales','totalPurchases','totalProfit','totalRemainingValue'])k:round(n(b[k])),
      'totalRemainingQty':round(n(b['totalRemainingQty']),1000)}).toList();
    final one=buckets.length==1?buckets.single:<String,dynamic>{};
    final unresolved=data['unresolved'] as List;
    final ready=estimates==0&&!rows.any((r)=>r['costUnverified']==true);
    final note=ready?'رصيد البداية محفوظ حسب الصنف والمخزن، وتُضاف إليه العمليات الجديدة فقط. قيمة المتبقي بسعر التكلفة الحالي. '
      'الأرباح التاريخية محسوبة حسب أساس السعر المختار؛ تكلفة الفواتير الجديدة محفوظة عند تسجيلها.'
      +(unresolved.isNotEmpty?' توجد ${unresolved.length} سجلات قديمة بمراجع مخازن غير موجودة؛ تفاصيلها محفوظة في الأرشيف.':''):
      'الرصيد المعتمد من SQLite ولا تُعاد إضافة الحركات القديمة إليه. قيمة المتبقي التقديرية حسب أساس السعر المختار للعرض والمراجعة فقط، ولا تدخل القيمة المعتمدة أو تعتمد المخزون. الكميات التاريخية غير المعتمدة تقديرية ولا تدخل في قيمة المخزون. '
      'اعتماد الكمية مستقل عن التكلفة؛ قيمة الرصيد القديم غير المعتمدة مستبعدة، وتدخل قيمة المشتريات الجديدة المسجلة فقط حتى اعتماد تكلفة الرصيد القديم. '
      'الأرباح التاريخية تقديرية حسب أساس السعر المختار؛ الربح المسجل متاح للفواتير المحلية. قيمة المتبقي بسعر التكلفة الحالي وليست تقييمًا تاريخيًا. '
      'استثناءات: ${unresolved.length} تحويل غير مكتمل، ${data['missingLines']} بند غير مرتبط، $unknownValue بند دون قيمة مالية معتمدة، $mixed صنف متعدد العملات.'
      + (data['incompleteTransferHistory']==true?' بعض التحويلات القديمة غير متوفرة في المصدر.':'');
    final histBuckets = histTotals.values.toList();
    final histMixedCurrencies = histBuckets.length > 1 || mixed > 0;
    final histAllVerified = histUnavailableCount == 0 && !histMixedCurrencies;
    final BigInt? histGrandTotalMinor = histAllVerified
        ? (histBuckets.isEmpty ? BigInt.zero : histTotalsMinor[histBuckets.single['currency']])
        : null;
    final num? histGrandTotal = histGrandTotalMinor == null
        ? null
        : NativeReportDecimal.fromMinorBigInt(histGrandTotalMinor).toDouble();
    return {'warehouses':warehouses,'warehouseStocks':warehouseStocks,'itemRows':rows,
      'totals':{'totalSales':one['totalSales']??0,'totalPurchases':one['totalPurchases']??0,
        'totalProfit':one['totalProfit']??0,'totalRemainingValue':one['totalRemainingValue']??0,
        'activeItemsCount':rows.where((r)=>r['hasMovement']==true).length,'profitBasis':basis},
      'totalsByCurrency':buckets,'movements':movementPage,'dataScopeNote':note,
      'historicalValuation':{
        'scope':{
          'fromDate':from.isEmpty?null:from,
          'toDate':to.isEmpty?null:to,
          'currency':filteredCurrency?currency:null,
          'warehouseId':scope.isEmpty?null:scope,
          'itemId':itemId.isEmpty?null:itemId,
        },
        'totals':{
          'costAvailability':histAllVerified?'verified':'unavailable',
          'totalRemainingValue':histGrandTotal,
          'totalRemainingValueMinor':histGrandTotalMinor?.toInt(),
          'verifiedItemsCount':histVerifiedCount,
          'unavailableItemsCount':histUnavailableCount,
          'mixedCurrenciesRequireApprovedConversion':histMixedCurrencies,
        },
        'totalsByCurrency':histBuckets,
        'legacyNumericFieldsAreEstimates':!histAllVerified||histMixedCurrencies,
      },
      'movementPage':{'offset':movementOffset,'limit':movementLimit,'totalCount':movements.length,
        'hasMore':hasMore,'nextOffset':hasMore?nextOffset:null},
      'anomalies':{'unverifiedItemsCount':estimates,'unresolvedTransfersCount':unresolved.length,'unresolvedTransfers':unresolved,
        'negativeComputedItems':rows.where((r)=>n(r['availableQty'])<0).take(50).map((r)=>
          {'id':r['id'],'name':r['name'],'netComputedQty':r['availableQty']}).toList()}};
  }
}
