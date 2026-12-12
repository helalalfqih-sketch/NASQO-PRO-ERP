import 'local_business_setup.dart';
import 'dart:convert';
import 'settings_projection.dart';
import 'package:sqflite/sqflite.dart';
import 'local_database.dart';
import 'local_invoice_roles.dart';
import 'local_master_catalog.dart';

/// Mutable workspace settings are independent of immutable import evidence.
class LocalWorkspaceSettings {
  LocalWorkspaceSettings(this.local);
  final LocalDatabase local;
  static const stateKey='workspace_settings_v1';
  static const fields={'businessProfile','userPreferences','companyName','defaultCurrency','whatsappProvider','whatsappInstantEnabled','whatsappPhone','cashierSettings','referenceDefaults','closedUntilDate'};

  static final RegExp _isoDatePattern = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$');

  /// Validates and normalizes `closedUntilDate` as a strict calendar `YYYY-MM-DD`.
  /// Returns `null` when clearing the lock (`null` or empty string).
  static String? normalizeClosedUntilDate(Object? value) {
    if (value == null) return null;
    if (value is! String) {
      throw ArgumentError('تاريخ إقفال الفترة المالية يجب أن يكون بصيغة YYYY-MM-DD.');
    }
    final trimmed = value.trim();
    if (trimmed.isEmpty) return null;
    final match = _isoDatePattern.firstMatch(trimmed);
    if (match == null) {
      throw ArgumentError('تاريخ إقفال الفترة المالية يجب أن يكون بصيغة YYYY-MM-DD.');
    }
    final year = int.parse(match.group(1)!);
    final month = int.parse(match.group(2)!);
    final day = int.parse(match.group(3)!);
    final parsed = DateTime.utc(year, month, day);
    if (parsed.year != year || parsed.month != month || parsed.day != day) {
      throw ArgumentError('تاريخ إقفال الفترة المالية غير صالح.');
    }
    return trimmed;
  }

  /// Authoritative transactional guard: rejects any financial mutation whose
  /// business date is on or before the workspace's `closedUntilDate`.
  static Future<void> assertDateNotClosed(DatabaseExecutor db, String? rawDate) async {
    final view = await inspect(db);
    view.requireSafe();
    final settings = view.values;
    final closedUntil = normalizeClosedUntilDate(settings['closedUntilDate']);
    if (closedUntil == null) return;
    final normalized = normalizeClosedUntilDate(rawDate);
    if (normalized == null) {
      throw StateError('لا يمكن الترحيل أو التسجيل بدون تاريخ صالح أثناء تفعيل إقفال الفترة المالية.');
    }
    if (normalized.compareTo(closedUntil) <= 0) {
      throw StateError(
        'لا يمكن الترحيل أو التسجيل في فترة مالية مغلقة (الفترة مغلقة حتى $closedUntil، وتاريخ المستند $normalized).',
      );
    }
  }

  // Inspection is read-only. Writers must preserve opaque extensions and must
  // never turn an unreadable lock into a fresh, unlocked workspace.
  static Future<SettingsProjection> inspect(DatabaseExecutor db) async {
    final rows = await db.query('erp_state', where: 'stateKey = ?', whereArgs: [stateKey]);
    final view = rows.isEmpty
        ? SettingsProjection(stateKey, {})
        : SettingsProjection.decode(stateKey, rows.single['payloadJson']);
    for (final field in fields) {
      if (!view.raw.containsKey(field)) continue;
      final value = view.raw[field];
      try {
        if (field == 'closedUntilDate') {
          view.values[field] = normalizeClosedUntilDate(value);
          continue;
        } else if (field == 'businessProfile') {
          LocalBusinessSetup.profile(value);
        } else if (field == 'userPreferences') {
          await LocalBusinessSetup.preferences(db, value, references: false);
        } else if (field == 'referenceDefaults') {
          _shapeReferences(value);
        } else if (field == 'cashierSettings') {
          _shapeCashier(value);
        } else if (field == 'whatsappInstantEnabled') {
          if (value is! bool) throw ArgumentError();
        } else {
          LocalBusinessSetup.text(value, field == 'companyName' ? 100 :
              field == 'whatsappPhone' ? 32 : 64, empty: field == 'whatsappPhone');
          if (field == 'whatsappProvider' && !const {'nasqo','external'}.contains(value)) {
            throw ArgumentError();
          }
          if (field == 'defaultCurrency' &&
              !(await LocalMasterCatalog.read(db, 'currencies')).any((r) => r['name'] == value)) {
            throw ArgumentError();
          }
        }
        view.values[field] = value;
      } on ArgumentError {
        view.reject(field);
      }
    }
    if (!await LocalInvoiceRoles.readable(db)) view.reject(LocalInvoiceRoles.stateKey);
    final markers = await db.query('erp_state',
        columns: ['stateKey', 'payloadJson'],
        where: 'stateKey IN (?,?)',
        whereArgs: ['automatic_stock_readiness_v1', 'automatic_reference_defaults_v1']);
    for (final row in markers) {
      final raw = row['payloadJson'];
      try {
        final marker = raw is String ? jsonDecode(raw) : null;
        if (marker is! String || marker.trim().isEmpty) view.reject('readiness');
      } on FormatException {
        view.reject('readiness');
      }
    }
    return view;
  }

  static Future<void> requireReadable(DatabaseExecutor db) async {
    (await inspect(db)).requireSafe();
  }

  static Future<Map<String,dynamic>> read(DatabaseExecutor db) async {
    final view = await inspect(db);
    view.requireSafe();
    // Preserve unknown keys and damaged preferences on unrelated writes.
    return view.raw;
  }

  Future<void> save(String workspace,Map<String,dynamic> input)async{
    await _write(workspace, input);
  }

  // Only acknowledge the value SQLite returned in the successful transaction.
  // A preference update must not load or provision the entire financial store.
  Future<Map<String,dynamic>> savePreferences(String workspace, dynamic preferences) async {
    final confirmed = await _write(workspace, {'userPreferences': preferences}, verifyPreferences: true);
    return confirmed!;
  }

  Future<Map<String,dynamic>?> _write(String workspace, Map<String,dynamic> input,
      {bool verifyPreferences = false}) async {
    if(workspace!='local-erp-workspace'||input.keys.any((k)=>!fields.contains(k)&&!['id','ownerId'].contains(k)))
      throw ArgumentError('Invalid settings');
    if(input['id']!=null&&input['id']!=workspace||input['ownerId']!=null&&input['ownerId']!=workspace)
      throw ArgumentError('Workspace mismatch');
    final hasClosedUntil = input.containsKey('closedUntilDate');
    final normalizedClosedUntil = hasClosedUntil ? normalizeClosedUntilDate(input['closedUntilDate']) : null;
    final db=await local.database;
    return db.transaction<Map<String,dynamic>?>((t)async{
      await LocalDatabase.requireLiveWorkspace(t);
      final next=await read(t);
      for(final k in fields){
        if(!input.containsKey(k))continue;
        final value=input[k];
        if(k=='closedUntilDate'){
          if(normalizedClosedUntil==null){
            next.remove('closedUntilDate');
          }else{
            next['closedUntilDate']=normalizedClosedUntil;
          }
          continue;
        }else if(k=='businessProfile'){
          LocalBusinessSetup.profile(value);
          if(next[k]==null || value['completedAt']!=next[k]['completedAt']) throw ArgumentError('Complete setup first');
        }else if(k=='userPreferences'){
          await LocalBusinessSetup.preferences(t,value);
        }else if(k=='referenceDefaults'){
          await validateReferences(t,value,input['defaultCurrency']??next['defaultCurrency']);
        }else if(k=='cashierSettings'){
          await validateCashier(t,value);
        }else if(k=='whatsappInstantEnabled'){
          if(value is! bool)throw ArgumentError('Invalid preference');
        }else{
          if(value is! String||value.length>(k=='companyName'?100:k=='whatsappPhone'?32:64))throw ArgumentError('Invalid preference');
          if(k=='companyName'&&value.trim().isEmpty)throw ArgumentError('Company name required');
          if(k=='whatsappProvider'&&!['nasqo','external'].contains(value))throw ArgumentError('Invalid provider');
          if(k=='defaultCurrency'){
            final allowed=(await LocalMasterCatalog.read(t,'currencies')).map((r)=>r['name']).toSet();
            if(!allowed.contains(value))throw ArgumentError('Currency not in the workspace');
          }
        }
        next[k]=value is String?value.trim():value;
      }
      await t.insert('erp_state',{'stateKey':stateKey,'payloadJson':jsonEncode(next),
        'updatedAt':DateTime.now().toUtc().toIso8601String()},conflictAlgorithm:ConflictAlgorithm.replace);
      if (!verifyPreferences) return null;
      final rows = await t.query('erp_state', columns: ['payloadJson'],
          where: 'stateKey = ?', whereArgs: [stateKey]);
      final persisted = jsonDecode(rows.single['payloadJson'] as String)['userPreferences'];
      if (persisted is! Map<String,dynamic> ||
          jsonEncode(persisted) != jsonEncode(input['userPreferences'])) {
        throw StateError('Preference persistence mismatch');
      }
      return persisted;
    });
  }
  static Future<Map<String,Map<String,dynamic>>> records(DatabaseExecutor db,String table,String collection)async{
    final rows=<String,Map<String,dynamic>>{};
    for(final r in await db.query('legacy_operational_rows',columns:['row_json'],where:'collection = ?',whereArgs:[collection])){
      final row=jsonDecode(r['row_json'] as String) as Map<String,dynamic>;rows[row['id'].toString()]=row;
    }
    for(final row in await db.query(table)){rows[row['id'].toString()]=row;}
    return rows;
  }
  static void _shapeReferences(dynamic value){
    const keys={'warehouseId','accountId','systemCashboxes','accountCashboxes','groupCashboxes'};
    if(value is! Map<String,dynamic>||value.length!=keys.length||value.keys.any((k)=>!keys.contains(k)))throw ArgumentError('Invalid document defaults');
    for(final k in ['warehouseId','accountId']){
      if(value[k] is! String||(value[k] as String).length>150)throw ArgumentError('Invalid document reference');
    }
    for(final k in ['systemCashboxes','accountCashboxes','groupCashboxes']){
      final m=value[k];
      if(m is! Map<String,dynamic>||m.length>20000||m.entries.any((e)=>e.key.isEmpty||e.key.length>150||['__proto__','constructor','prototype'].contains(e.key)||e.value is! int||e.value<=0))throw ArgumentError('Invalid cashbox defaults');
    }
  }
  static Future<void> validateReferences(DatabaseExecutor db,dynamic value,dynamic defaultCurrency)async{
    _shapeReferences(value);
    final warehouses=await records(db,'warehouses','warehouses'),accounts=await records(db,'accounts','accounts');
    final boxes=await LocalMasterCatalog.read(db,'cashboxes'),groups=await LocalMasterCatalog.read(db,'accountGroups');
    final currencies=(await LocalMasterCatalog.read(db,'currencies')).map((c)=>c['name']).toSet();
    String? currencyOf(dynamic code){
      if(currencies.contains(code))return code as String;
      for(final e in LocalMasterCatalog.currencyCodes.entries){if(e.value==code)return e.key;}
      return null;
    }
    bool boxMatches(dynamic id,dynamic currency)=>currency!=null&&boxes.any((b)=>b['id']==id&&b['currencyCode']==currency&&b['isActive']!=false&&b['state']!=0);
    if(value['warehouseId']!=''&&!warehouses.containsKey(value['warehouseId']))throw ArgumentError('Missing default warehouse');
    final a=accounts[value['accountId']];
    if(value['accountId']!=''&&(a==null||a['isCashAccount']==true||a['isCashAccount']==1||currencyOf(a['currency'])!=(defaultCurrency??'ريال')))throw ArgumentError('Invalid default account');
    for(final e in (value['systemCashboxes'] as Map).entries){if(!currencies.contains(e.key)||!boxMatches(e.value,e.key))throw ArgumentError('Invalid system cashbox');}
    for(final e in (value['accountCashboxes'] as Map).entries){if(!accounts.containsKey(e.key)||!boxMatches(e.value,currencyOf(accounts[e.key]?['currency'])))throw ArgumentError('Invalid account cashbox');}
    for(final e in (value['groupCashboxes'] as Map).entries){
      final matches=groups.where((g)=>g['id'].toString()==e.key);
      if(matches.isEmpty||!boxMatches(e.value,matches.first['currencyCode']))throw ArgumentError('Invalid group cashbox');
    }
  }

  static void _shapeCashier(dynamic value){
    const keys={'warehouseId','cashboxId','accountId','currency','quickItemIds'};
    if(value is! Map<String,dynamic>||value.length!=keys.length||value.keys.any((k)=>!keys.contains(k)))throw ArgumentError('Invalid cashier settings');
    for(final k in ['warehouseId','accountId','currency']){
      if(value[k] is! String||(value[k] as String).length>150)throw ArgumentError('Invalid cashier reference');
    }
    final ids=value['quickItemIds'],box=value['cashboxId'];
    if(ids is! List||ids.length>20000||ids.any((id)=>id is! String||id.isEmpty||id.length>150)||ids.toSet().length!=ids.length||box!=null&&(box is! int||box<=0))throw ArgumentError('Invalid cashier shortcuts');
  }
  static Future<void> validateCashier(DatabaseExecutor db,dynamic value)async{
    _shapeCashier(value);
    final ids=value['quickItemIds'] as List,box=value['cashboxId'],currency=value['currency'];
    if(!(await LocalMasterCatalog.read(db,'currencies')).any((r)=>r['name']==currency))throw ArgumentError('Invalid cashier currency');
    final warehouses=await records(db,'warehouses','warehouses'),accounts=await records(db,'accounts','accounts'),inventory=await records(db,'inventory_items','inventory');
    if(value['warehouseId']!=''&&!warehouses.containsKey(value['warehouseId']))throw ArgumentError('Missing cashier warehouse');
    if(value['accountId']!=''){
      final a=accounts[value['accountId']];
      if(a==null||a['isCashAccount']==true||a['isCashAccount']==1||![currency,LocalMasterCatalog.currencyCodes[currency]].contains(a['currency']))throw ArgumentError('Invalid cashier customer');
    }
    if(box!=null&&!(await LocalMasterCatalog.read(db,'cashboxes')).any((b)=>b['id']==box&&b['currencyCode']==currency&&b['isActive']!=false&&b['state']!=0))throw ArgumentError('Invalid cashier cashbox');
    if(ids.any((id)=>!inventory.containsKey(id)||inventory[id]?['isActive']==false))throw ArgumentError('Missing cashier item');
  }

  static Future<void> attach(DatabaseExecutor db,Map<String,dynamic> snapshot)async{
    final view = await inspect(db);
    final saved = view.values;
    if (view.invalid.isNotEmpty) {
      saved['settingsRecovery'] = view.unsafe ? 'blocked' : 'preferences';
    }
    final ws=<String,dynamic>{...Map<String,dynamic>.from(snapshot['workspace'] as Map),...saved};
    snapshot['workspace']=ws;
    snapshot['activeCurrency']=ws['defaultCurrency'];
  }
}
