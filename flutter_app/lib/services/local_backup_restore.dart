import 'stock_quantity_approval_state.dart';
import 'dart:convert';
import 'automatic_stock_baseline.dart';
import 'local_workspace_readiness.dart';
import 'inventory_locations.dart';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:cryptography/cryptography.dart' show SecretKey;
import 'backup_encryption.dart';
import 'package:sqflite/sqflite.dart';
import '../models/erp_models.dart' show CurrencyCode;
import 'local_database.dart';
import 'local_workspace_settings.dart';
import 'local_business_setup.dart';
import 'legacy_stock_projection.dart';
import 'legacy_sql_dump.dart';
import 'stock_invoice_commands.dart';
import 'stock_quantity.dart';
import 'native_financial_numbers.dart';
import 'legacy_source_details.dart';
import 'unassigned_catalog.dart';

/// Native backups restore operational tables. Recognized SmartPro and unified
/// web backups support explicit operational activation or isolated review.
class BackupCandidate {
  const BackupCandidate(this.name,this.format,this.bytes,this.sha,this.collections,
    this.meta,this.nativeTables,{this.issuedLedgerNumbers=const []});
  final List<int> issuedLedgerNumbers;
  final String name,format,sha;
  final Uint8List bytes;
  final Map<String,List<Map<String,dynamic>>> collections;
  final Map<String,dynamic> meta;
  final Map<String,List<Map<String,dynamic>>>? nativeTables;
  bool get native => nativeTables!=null;
  bool get legacy => format=='legacy-sqlite'||format=='legacy-sql';
  bool get unified => LocalBackupRestore.knownFormats.contains(format);
  bool get operational => native||legacy||unified;
  Map<String,int> get counts => (nativeTables??collections).map((k,v)=>MapEntry(k,v.length));
}

class LocalBackupRestore {
  LocalBackupRestore(this.local);
  final LocalDatabase local;
  static const maxBytes=BackupEncryption.maxPortableBytes;
  static const maxRowsPerTable=100000;
  static const nativeFormat='nasqo-android-backup-v1';
  static const tables=[
    'accounts','warehouses','inventory_items','ledger_entries','erp_state',
    'journal_entries','journal_lines','invoice_lines','stock_movements',
    'stock_posting_documents','stock_posting_lines','inventory_unit_settings',
    'sync_outbox','bridge_idempotency_keys','sync_state','sync_inbox','sync_conflicts',
    ...legacyOperationalTables,
    'legacy_stock_openings',
  ];
  static const legacyOperationalTables=['legacy_operational_source','legacy_operational_chunks','legacy_operational_rows','legacy_unverified_stock'];
  static const collections=['currencies','accountGroups','cashboxes','accounts','warehouses','inventory','ledger'];
  static const knownFormats=['nasqo-unified-sqlite-export-v1','nasqo-unified-sqlite-export-v2','nasqo-pro-erp-backup'];
  static Map<String,dynamic> object(Object? v){
    if(v is! Map<String,dynamic>) throw const FormatException('Expected JSON object');
    return v;
  }
  static List<Map<String,dynamic>> rows(Object? v){
    if(v is! List||v.length>maxRowsPerTable) throw const FormatException('Invalid collection size');
    return v.map(object).toList();
  }
  static String str(Object? v,[String fallback=''])=>v==null?fallback:v.toString();
  static num numValue(Object? v,[num fallback=0]){
    if(v==null||v=='')return NativeFinancialNumbers.requireNumber(fallback);
    return NativeFinancialNumbers.parse(v,historical:true);
  }

  // Normalize only supplied numeric fields in the projection. Older sources
  // omit optional fields or leave them blank. The original bytes stay intact.
  static void _movementNumbers(Map<String, dynamic> row, List<String> fields) {
    for (final field in fields) {
      final raw = row[field];
      if (raw == null || raw is String && raw.trim().isEmpty) continue;
      row[field] = NativeFinancialNumbers.parse(raw, historical: true);
    }
  }
  static int integer(Object? v,[int fallback=0]){
    final n=numValue(v,fallback);
    if(n!=n.round()||n.abs()>9007199254740991)throw const FormatException('Invalid integer');
    return n.toInt();
  }
  static const _invalidExchangeRate = 'سعر الصرف في النسخة الاحتياطية غير صالح.';
  static const _unsupportedWebPurchasePrice =
      'تحتوي النسخة على سعر الشراء الافتراضي الذي لا يحفظه هذا الإصدار من Android. افتح النسخة على الويب؛ لم تُستبدل بيانات العمل.';

  static void _requireWebPurchasePriceCompatibility(
      Iterable<Map<String,dynamic>> inventory, String key) {
    // A configured zero is still an explicit catalog policy, not an absent
    // default. Do not silently fall back to the historical average on import.
    if (inventory.any((row) => row[key] != null)) {
      throw const FormatException(_unsupportedWebPurchasePrice);
    }
  }

  static bool _isLegacyZeroRegister(Map<String,dynamic> row) {
    final origin = row['sourceOrigin'];
    final legs = row['journalLines'];
    return (origin == 'legacy_sqlite' || origin == 'smartpro_sql') &&
        (legs == null || (legs is List && legs.isEmpty)) &&
        row['exchangeRate'] != null && numValue(row['exchangeRate'], 1) == 0;
  }

  // Older Android imports could copy a Web register's zero sentinel into the
  // live ledger. The native report requires its effective rate (one). Migrate
  // only a matching archived, unposted register and retain the original row and bytes.
  Future<void> _validateNativeLedgerRates(Map<String,List<Map<String,dynamic>>> data) async {
    final historical = <String,Map<String,dynamic>>{};
    for (final row in data['ledger_entries']!) {
      final rate = NativeFinancialNumbers.requireNumber(row['exchangeRate']);
      if (rate > 0) continue;
      if (rate < 0 || row['postingStatus'] != 'historical_unposted' || row['id'] is! String) {
        throw const FormatException(_invalidExchangeRate);
      }
      historical[row['id'] as String] = row;
    }
    if (historical.isEmpty) return;
    if (data['legacy_operational_source']!.length != 1 || data['legacy_operational_chunks']!.isEmpty ||
        data['journal_entries']!.any((row) => historical.containsKey(row['id']))) {
      throw const FormatException(_invalidExchangeRate);
    }
    // An editable archive index or an unposted label alone cannot grant a native
    // entry the exception. Match the original register in the checksum-verified file.
    final bytes = _originalBytes(data['legacy_operational_source']!.single, data['legacy_operational_chunks']!);
    final dir = await Directory.systemTemp.createTemp('nasqo-original-register-');
    late final Map<String,dynamic> originalAccounts;
    try {
      final file = await File('${dir.path}/original.back').writeAsBytes(bytes);
      final original = await _inspectUncompressed(file, 'original.back', originalWebOnly: true);
      originalAccounts = {
        for (final entry in original.collections['ledger']!)
          if (entry['sourceExchangeRate'] != null) ident(entry['id']): entry['accountId'],
      };
    } finally {
      await dir.delete(recursive: true);
    }
    for (final archived in data['legacy_operational_rows']!) {
      if (archived['collection'] != 'ledger') continue;
      final row = historical.remove(archived['record_id']);
      if (row == null) continue;
      if (archived['row_json'] is! String) throw const FormatException(_invalidExchangeRate);
      final original = object(jsonDecode(archived['row_json'] as String));
      if (!originalAccounts.containsKey(row['id']) || originalAccounts[row['id']] != row['accountId'] ||
          original['id'] != row['id'] || original['accountId'] != row['accountId'] ||
          !_isLegacyZeroRegister(original)) {
        throw const FormatException(_invalidExchangeRate);
      }
      row['exchangeRate'] = 1;
    }
    if (historical.isNotEmpty) throw const FormatException(_invalidExchangeRate);
  }

  static Uint8List _originalBytes(Map<String,dynamic> source, List<Map<String,dynamic>> chunks) {
    if (chunks.any((chunk) => chunk['ordinal'] is! int || chunk['data_base64'] is! String)) {
      throw const FormatException('Invalid original source chunk');
    }
    final ordered = [...chunks]..sort((a,b) => (a['ordinal'] as int).compareTo(b['ordinal'] as int));
    final bytes = BytesBuilder(copy: false);
    for (var i = 0; i < ordered.length; i++) {
      if (ordered[i]['ordinal'] != i) throw StateError('Missing original source chunk');
      bytes.add(base64Decode(ordered[i]['data_base64'] as String));
      if (bytes.length > maxBytes) throw const FormatException('Original backup exceeds supported size');
    }
    final result = bytes.takeBytes();
    if (sha256.convert(result).toString() != source['sha']) throw StateError('Original source checksum mismatch');
    return result;
  }
  static bool flag(Object? v)=>v==true||v==1||v=='1';
  // Native backups contain typed SQLite rows, unlike legacy text imports.
  // Reject malformed REAL/minor-unit columns before destination replacement;
  // do not round valid historical costs, quantities or small exchange rates.
  Future<void> _validateNativeFinancialColumns(Map<String,List<Map<String,dynamic>>> data) async {
    const realColumns = <String,List<String>>{
      'accounts':['creditLimit','openingBalance'],
      'ledger_entries':['amount'],
      'inventory_items':['quantity','avgCost','minThreshold'],
      'invoice_lines':['quantity'],
      'stock_movements':['quantity_delta'],
      'stock_posting_lines':['quantity','before_quantity','after_quantity'],
      'legacy_stock_openings':['quantity'],
    };
    const integerColumns = <String,List<String>>{
      'journal_lines':['debit_minor','credit_minor'],
      'invoice_lines':['unit_price_minor'],
      'stock_posting_lines':['before_value','after_value'],
      'legacy_stock_openings':['value_minor'],
    };
    await _validateNativeLedgerRates(data);
    // Native tables use enum names for operational currencies and 'unresolved'
    // for zero-opening/unposted historical entries without a supported currency.
    for (final row in data['accounts']!) {
      final cur = row['currency'];
      final validOperational = CurrencyCode.values.any((code) => code.name == cur);
      final validUnresolved =
          cur == 'unresolved' && numValue(row['openingBalance']) == 0;
      if (!validOperational && !validUnresolved) {
        throw const FormatException('Unknown native currency');
      }
    }
    for (final row in data['ledger_entries']!) {
      final cur = row['currency'];
      final validOperational = CurrencyCode.values.any((code) => code.name == cur);
      final validUnresolved = cur == 'unresolved' &&
          (row['postingStatus'] == 'historical_unposted' ||
              row['postingStatus'] == 'draft');
      if (!validOperational && !validUnresolved) {
        throw const FormatException('Unknown native currency');
      }
    }
    // These financial records are stored as JSON text in SQLite. The outer
    // backup decoder cannot check numbers inside JSON string literals.
    const stockJson = {
      'stock_posting_documents': 'document_json',
      'stock_posting_lines': 'line_json',
    };
    for (final field in stockJson.entries) {
      for (final row in data[field.key]!) {
        final raw = row[field.value];
        if (raw is! String) throw const FormatException('Invalid stock record');
        object(NativeFinancialNumbers.decodeJson(raw));
      }
    }
    for(final table in realColumns.entries){
      for(final row in data[table.key] ?? <Map<String,dynamic>>[]){
        for(final column in table.value){
          NativeFinancialNumbers.requireNumber(row[column]);
        }
      }
    }
    for(final table in integerColumns.entries){
      for(final row in data[table.key] ?? <Map<String,dynamic>>[]){
        for(final column in table.value){
          final value=NativeFinancialNumbers.requireNumber(row[column]);
          if(value.abs()>9007199254740991 || value!=value.truncate()){
            throw const FormatException(NativeFinancialNumbers.errorMessage);
          }
        }
      }
    }
  }

  static String ident(Object? v){
    final id=str(v);
    if(id.isEmpty||id.length>256)throw const FormatException('Missing or long record identity');
    return id;
  }
  static String currency(Object? v){
    final s=str(v,'ريال');
    return const {'sar':'ريال','usd':'دولار','eur':'يورو','currency2':'عملة 2'}[s]??s;
  }
  static String _projectCurrency(Map<String, dynamic> row, String field, String fallback) {
    if (!row.containsKey(field)) return fallback;
    final value = row[field];
    return str(value).trim().isEmpty ? 'عملة غير معرّفة' : currency(value);
  }
  static bool sqlite(Uint8List b)=>b.length>=16&&ascii.decode(b.sublist(0,15),allowInvalid:true)=='SQLite format 3'&&b[15]==0;

  /// Fail before loading a table the importer cannot read. The count and
  /// export must share the same transaction, including safety-copy leases.
  static Future<void> requirePortableSize(DatabaseExecutor db)async{
    final counts=tables.map((name)=>'SELECT COUNT(*) AS n FROM "$name"').join(' UNION ALL ');
    if((await db.rawQuery('SELECT 1 FROM ($counts) WHERE n > ? LIMIT 1',[maxRowsPerTable])).isNotEmpty){
      throw StateError('تجاوز أحد الجداول حد النسخ والاستعادة البالغ $maxRowsPerTable سجل.');
    }
  }

  static Future<Map<String,dynamic>> _readNative(DatabaseExecutor db,{bool forExport=false})async{
    if(forExport)await requirePortableSize(db);
    return <String,dynamic>{for(final name in tables)name:await db.query(name,orderBy:'rowid')};
  }

  static const _pristineKey='automatic_pristine_setup_v1';
  static Future<bool> isEmpty(DatabaseExecutor db)async =>
    (await _readNative(db)).values.every((v)=>(v as List).isEmpty);
  static String _setupFingerprint(Map<String,dynamic> data)=>sha256.convert(utf8.encode(jsonEncode({
    ...data,'erp_state':(data['erp_state'] as List).where((r)=>r['stateKey']!=_pristineKey).toList(),
  }))).toString();
  static Future<void> markPristineSetup(DatabaseExecutor db)async{
    final digest=_setupFingerprint(await _readNative(db));
    await db.insert('erp_state',{'stateKey':_pristineKey,'payloadJson':jsonEncode(digest),
      'updatedAt':DateTime.now().toUtc().toIso8601String()});
  }
  static bool _onlyUntouchedSetup(Map<String,dynamic> data){
    if(tables.where((n)=>!['accounts','warehouses','erp_state'].contains(n)).any((n)=>(data[n] as List).isNotEmpty))return false;
    if((data['warehouses'] as List).length!=1||(data['warehouses'] as List).single['id']!='nasqo-default-warehouse')return false;
    if((data['accounts'] as List).any((a)=>a['openingBalance']!=0||
      !(a['id'] as String).startsWith('nasqo-')||
      !RegExp(r'^nasqo:(system|default):').hasMatch(a['note'] as String)))return false;
    final markers=(data['erp_state'] as List).where((r)=>r['stateKey']==_pristineKey).toList();
    return markers.length==1&&jsonDecode(markers.single['payloadJson'] as String)==_setupFingerprint(data);
  }

  Future<Uint8List> exportNative()async{
    final db=await local.database;
    final data=await db.transaction((t)async{
      await LocalDatabase.requireLiveWorkspace(t);
      return _readNative(t,forExport:true);
    });
    return _encodeNative(data);
  }

  static Uint8List _encodeNative(Map<String,dynamic> data){
    final payload=jsonEncode({'schemaVersion':LocalDatabase.dbVersion,'tables':data});
    final bytes=Uint8List.fromList(utf8.encode(jsonEncode({
      'format':nativeFormat,'sha256':sha256.convert(utf8.encode(payload)).toString(),'payload':payload,
    })));
    if(bytes.length>maxBytes)throw StateError('Backup exceeds supported size');
    return bytes;
  }

  static Future<void> _requireLocalReplacement(DatabaseExecutor db)async{
    if((await db.query('erp_state',where:'stateKey = ?',whereArgs:['sync_workspace_binding'],limit:1)).isNotEmpty)
      throw StateError('قاعدة العمل مرتبطة بالمزامنة؛ لا يمكن استبدالها محليًا');
    if((await db.query('sync_outbox',where:'acknowledged_at IS NOT NULL OR server_revision IS NOT NULL',limit:1)).isNotEmpty||
       (await db.query('sync_state',limit:1)).isNotEmpty||
       (await db.query('sync_inbox',limit:1)).isNotEmpty||
       (await db.query('sync_conflicts',limit:1)).isNotEmpty){
      throw StateError('توجد آثار مزامنة سابقة؛ لا يمكن استبدال قاعدة العمل بهذه الطريقة');
    }
  }

  /// Return the exact working database export even if an isolated archive is
  /// being reviewed. The caller must save and verify it before replacement.
  /// No mutations occur while preparing the export.
  Future<Uint8List?> replacementBackup()async{
    final db=await local.database;
    return db.transaction((t)async{
      await _requireLocalReplacement(t);
      final data=await _readNative(t,forExport:true);
      if(data.values.every((rows)=>(rows as List).isEmpty)||_onlyUntouchedSetup(data))return null;
      return _encodeNative(data);
    });
  }

  /// Call inside the same transaction as restoration. An explicitly exported
  /// snapshot is a compare-and-swap lease: changed data invalidates the lease.
  /// Foreign keys stay enabled; the child tables are deleted before parents.
  static Future<void> prepareRestoreDestination(Transaction txn,{String? replacementSha})async{
    await _requireLocalReplacement(txn);
    if(replacementSha==null){
      if(_onlyUntouchedSetup(await _readNative(txn))){
        for(final name in tables.reversed){await txn.delete(name);}
        return;
      }
      for(final name in tables.where((n)=>n!='erp_state')){
        if((await txn.query(name,limit:1)).isNotEmpty)
          throw StateError('قاعدة العمل ليست فارغة؛ يجب تصدير نسخة منها أولًا وتأكيد الاستبدال');
      }
      return;
    }
    final current=_encodeNative(await _readNative(txn,forExport:true));
    if(sha256.convert(current).toString()!=replacementSha)
      throw StateError('تغيرت البيانات بعد التصدير؛ أعد حفظ نسخة منها قبل الاستبدال');
    for(final name in tables.reversed){await txn.delete(name);}
  }

  /// The picker supplies a private copy. A protected file must authenticate
  /// before inspecting its contents, requesting a replacement or writing data.
  /// A cancelled prompt never falls through to the legacy plaintext parser.
  Future<BackupCandidate?> inspectPortable(File file, String name, {
    required Future<SecretKey?> Function() requestRecoveryKey,
  }) async {
    final length = await file.length();
    if (length < 1 || length > maxBytes) {
      throw const FormatException('Unsupported file size');
    }
    final reader = await file.open();
    final bool protected;
    try {
      protected = BackupEncryption.hasEnvelopeHeader(
          await reader.read(BackupEncryption.headerLength));
    } finally {
      await reader.close();
    }
    if (!protected) {
      if (name.toLowerCase().endsWith('.encrypted.back')) {
        throw const FormatException('ترويسة النسخة المشفّرة غير صالحة');
      }
      return inspect(file, name);
    }
    if (length <= BackupEncryption.envelopeOverhead) {
      throw const FormatException('النسخة المشفّرة غير مكتملة');
    }
    final key = await requestRecoveryKey();
    if (key == null) return null;
    final plain = await BackupEncryption.decryptPortable(await file.readAsBytes(), key);
    // Native JSON stays in memory. Only SQLite requires a read-only file.
    if (!sqlite(plain)) {
      return _inspectUncompressed(file, name, authenticatedBytes: plain);
    }
    final dir = await Directory.systemTemp.createTemp('nasqo-protected-');
    try {
      final decoded = await File('${dir.path}/verified.back').writeAsBytes(plain, flush: true);
      return await _inspectUncompressed(decoded, name);
    } finally {
      await dir.delete(recursive: true);
    }
  }

  Future<BackupCandidate> inspect(File file,String name)async{
    final length=await file.length();
    if(length<1||length>maxBytes)throw const FormatException('Unsupported file size');
    final head=await file.openRead(0,length>=2?2:1).first;
    if(head.length==2&&head[0]==0x1f&&head[1]==0x8b){
      final dir=await Directory.systemTemp.createTemp('nasqo-gzip-');
      try{
        final decoded=File('${dir.path}/decoded.back');
        final sink=decoded.openWrite();
        var size=0;
        try{
          await for(final chunk in file.openRead().transform(gzip.decoder)){
            size+=chunk.length;
            if(size>maxBytes)throw const FormatException('Decompressed backup exceeds 128 MB');
            sink.add(chunk);
          }
          await sink.flush();
        }finally{await sink.close();}
        // Only one compression layer is accepted. Archive the decoded
        // original SQLite/JSON payload, matching the web restore path.
        return await _inspectUncompressed(decoded,name);
      }finally{await dir.delete(recursive:true);}
    }
    return _inspectUncompressed(file,name);
  }

  Future<BackupCandidate> _inspectUncompressed(File file,String name,{bool originalWebOnly=false,Uint8List? authenticatedBytes})async{
    final length=authenticatedBytes?.length??await file.length();
    if(length<1||length>maxBytes)throw const FormatException('Unsupported file size');
    final bytes=authenticatedBytes??await file.readAsBytes();
    final hash=sha256.convert(bytes).toString();
    if(bytes.length>=2&&bytes[0]==0x50&&bytes[1]==0x4b)
      throw const FormatException('فك ضغط ZIP أولًا ثم اختر ملف النسخة الداخلية');
    if(sqlite(bytes)){
      final source=await openDatabase(file.path,readOnly:true,singleInstance:false);
      try{
        final check=await source.rawQuery('PRAGMA integrity_check(1)');
        if(check.length!=1||check.single.values.single!='ok')throw const FormatException('SQLite integrity check failed');
        final schema=await source.rawQuery("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        final names=schema.map((r)=>r['name'] as String).toSet();
        if(schema.any((r)=>str(r['sql']).toUpperCase().contains('CREATE VIRTUAL TABLE')))throw const FormatException('Virtual tables unsupported');
        Future<List<Map<String,dynamic>>> get(String table)async{
          if(!names.contains(table))return [];
          final count=await source.rawQuery('SELECT COUNT(*) AS n FROM "$table"');
          if((count.single['n'] as int)>maxRowsPerTable)throw const FormatException('Too many records');
          return (await source.query(table)).map((r)=>Map<String,dynamic>.from(r)).toList();
        }
        if(names.containsAll(tables.where((n)=>!legacyOperationalTables.contains(n)&&n!='legacy_stock_openings'))&&!names.contains('workspaces')){
          if (originalWebOnly) throw const FormatException('Expected original Web register');
          if((legacyOperationalTables.any(names.contains)||names.contains('legacy_stock_openings'))&&!names.containsAll(legacyOperationalTables))throw const FormatException('Incomplete operational archive');
          if(names.contains('backup_review_sources')&&(await get('backup_review_sources')).isNotEmpty)throw const FormatException('Use the native export option for operational data or export the archived original separately');
          final core={for(final table in tables)table:await get(table)};
          await _validateNativeFinancialColumns(core);
          return BackupCandidate(name,'native-sqlite',bytes,hash,{}, {},core);
        }
        if(names.containsAll(['customers','stores','products'])&&(names.contains('input_move')||names.contains('bounds'))){
          if (originalWebOnly) throw const FormatException('Expected original Web register');
          final sourceTables=<String,List<Map<String,dynamic>>>{};
          for(final n in ['customers','stores','products','currencies','boxes','cboxes','input_move','bounds','bill_details','bill_details2','store_trans','trans_details','offers','offer_bill_details','offer_sbill_details','bin','bin_bill_details','bin_bill_details2','alerts']){
            sourceTables[n]=await get(n);
          }
          return _legacy(name,bytes,hash,sourceTables);
        }
        if(names.containsAll(['workspaces','accounts','warehouses','inventory_items','ledger_entries'])){
          final workspace=await get('workspaces');
          if(workspace.length!=1)throw const FormatException('Select a single-workspace backup');
          final ws=ident(workspace.single['id']);
          final core=<String,List<Map<String,dynamic>>>{};
          for(final n in ['accounts','warehouses','inventory_items','ledger_entries','currencies','account_groups','cashboxes','invoice_lines','stock_transfers','stock_transfer_lines','price_offers','price_offer_lines','issued_document_numbers']){
            final data=await get(n);
            if(data.any((r)=>r['workspace_id']!=ws))throw const FormatException('Mixed workspaces');
            core[n]=data;
          }
          return _serverSqlite(name,bytes,hash,workspace.single,core,hasTransfers:names.containsAll(['stock_transfers','stock_transfer_lines']));
        }
        throw const FormatException('Unknown SQLite backup schema');
      }finally{await source.close();}
    }
    final decoded=utf8.decode(bytes).replaceFirst('\uFEFF','');
    if(LegacySqlDump.looksLike(decoded,name)){
      if (originalWebOnly) throw const FormatException('Expected original Web register');
      return _legacy(name,bytes,hash,LegacySqlDump.parse(decoded),format:'legacy-sql');
    }
    final root=object(NativeFinancialNumbers.decodeJson(decoded));
    if(root['format']==nativeFormat){
      if (originalWebOnly) throw const FormatException('Expected original Web register');
      final payload=root['payload'];
      if(payload is! String||sha256.convert(utf8.encode(payload)).toString()!=root['sha256'])throw const FormatException('Backup checksum mismatch');
      final body=object(NativeFinancialNumbers.decodeJson(payload));
      final version=body['schemaVersion'];
      if(version is! int||version<7||version>LocalDatabase.dbVersion)throw const FormatException('Native backup schema version mismatch');
      final data=object(body['tables']);
      final required=tables.where((n)=>(version!=7||!legacyOperationalTables.contains(n))&&(version>=9||n!='legacy_stock_openings'));
      if(data.keys.toSet().difference(tables.toSet()).isNotEmpty||required.any((n)=>data[n] is! List))throw const FormatException('Incomplete native backup');
      final nativeRows={for(final n in tables)n:rows(data.containsKey(n)?data[n]:[])};
      await _validateNativeFinancialColumns(nativeRows);
      return BackupCandidate(name,nativeFormat,bytes,hash,{}, {},nativeRows);
    }
    if(!knownFormats.contains(root['format'])||![1,2].contains(root['version']))throw const FormatException('Unsupported JSON backup format');
    return _web(name,bytes,hash,root);
  }

  // Android has one ledger series. The independent Web journal book stays
  // in the immutable archived source and never advances the native ledger.
  static List<int> _issuedNumbers(Object? source, Object? workspace){
    if(workspace is! String||workspace.trim().isEmpty)throw const FormatException('Missing issued-number workspace');
    final ledger=<int>{},journals=<int>{};
    for(final row in rows(source)){
      final number=row['number'],book=row['book'];
      if(row.length!=3||row['workspace_id']!=workspace||
          (book!='ledger'&&book!='journal')||number is! int||number<1||number>2147483647||
          !(book=='ledger'?ledger:journals).add(number)){
        throw const FormatException('Invalid issued document number');
      }
    }
    return List<int>.unmodifiable(ledger);
  }

  static List<int> _snapshotNumbers(Map<String,dynamic> root){
    if(!root.containsKey('sqliteSnapshot'))return const [];
    final snapshot=object(root['sqliteSnapshot']);
    final tables=object(snapshot['tables']);
    final workspaces=rows(tables['workspaces']);
    final projected=object(root['workspace']);
    final id=projected['id'];
    final version=snapshot['schemaVersion'];
    final hasNumbers=snapshot.containsKey('issuedNumbers');
    final manifest={
      'format':snapshot['format'],'schemaVersion':version,'tables':tables,
      if(hasNumbers)'issuedNumbers':snapshot['issuedNumbers'],
    };
    if(snapshot['format']!='nasqo-workspace-tables-v1'||version is! int||version<3||version>6||
        workspaces.length!=1||id is! String||id.isEmpty||workspaces.single['id']!=id||
        snapshot['sha256']!=sha256.convert(utf8.encode(jsonEncode(manifest))).toString()){
      throw const FormatException('Invalid Web workspace manifest or checksum');
    }
    _verifyProjectedCalendar(workspaces.single,projected);
    _requireWebPurchasePriceCompatibility(rows(tables['inventory_items'] ?? []),
      'default_purchase_price_minor');
    return hasNumbers?_issuedNumbers(snapshot['issuedNumbers'],id):const [];
  }

  // The Web checksum covers the table manifest, not the separate projection
  // used for Android activation. Missing columns are valid on older schemas.
  // A present SQL NULL projects to an omitted setting on the Web.
  static void _verifyProjectedCalendar(Map<String,dynamic> row,Map<String,dynamic> projected){
    try{
      final source=_serverWorkspace({
        'closed_until_date':row['closed_until_date'],
        'business_profile_json':row['business_profile_json'],
      });
      if(row.containsKey('closed_until_date')&&
          projected['closedUntilDate']!=source['closedUntilDate']){
        throw const FormatException('Projected fiscal lock differs from Web manifest');
      }
      if(row.containsKey('business_profile_json')){
        final stored=source['businessProfile'];
        final display=projected['businessProfile'];
        if(projected.containsKey('businessProfile'))LocalBusinessSetup.profile(display);
        if(stored?['timezone']!=display?['timezone']||
            stored?['fiscalYearStartMonth']!=display?['fiscalYearStartMonth']){
          throw const FormatException('Projected calendar differs from Web manifest');
        }
      }
    }on ArgumentError{
      throw const FormatException('Invalid Web workspace calendar');
    }
  }

  BackupCandidate _web(String name,Uint8List bytes,String hash,Map<String,dynamic> root,{List<int>? sqliteNumbers}){
    final ws=object(root['workspace']);
    final issued=sqliteNumbers??_snapshotNumbers(root);
    if(str(ws['companyName']).trim().isEmpty)throw const FormatException('Company name missing');
    final data={for(final k in collections)k:rows(root[k]??[]).map((r)=>Map<String,dynamic>.from(r)).toList()};
    _requireWebPurchasePriceCompatibility(data['inventory']!, 'defaultPurchasePrice');
    final defaultCurrency=currency(ws['defaultCurrency']??ws['baseCurrency']);
    if(root['erpData']!=null&&root['erpData'] is! Map)throw const FormatException('Invalid ERP data');
    // These are not part of the recognized web bundle layout. Do not
    // silently drop independent accounting journal tables.
    for(final key in ['journalEntries','journalLines']){
      if(root[key]!=null&&rows(root[key]).isNotEmpty)throw const FormatException('Separate journal tables require a native backup');
    }
    if(!['accounts','warehouses','inventory','ledger'].every(root.containsKey))throw const FormatException('Incomplete core backup');
    final accountIds=<String>{};
    final warehouseIds=<String>{};
    final inventoryIds=<String>{};
    final ledgerIds=<String>{};
    final unknownLedger = (Object? val) {
      final t = str(val).trim();
      return t == 'عملة غير معرّفة' || t.startsWith('عملة غير معرّفة ');
    };
    for(final row in data['accounts']!){
      final id=ident(row['id']);
      if(!accountIds.add(id)||str(row['name']).trim().isEmpty)throw const FormatException('Invalid account');
      row['id']=id;
      row['currency'] = _projectCurrency(row, 'currency', defaultCurrency);
      numValue(row['openingBalance']);numValue(row['creditLimit']);
      if(!['purchases','sales','clients','employees','transfers','shop'].contains(row['category']))throw const FormatException('Unknown account category');
    }
    for(final row in data['warehouses']!){
      final id=ident(row['id']);
      if(!warehouseIds.add(id)||str(row['name']).trim().isEmpty)throw const FormatException('Invalid warehouse');
      row['id']=id;
    }
    for(final row in data['inventory']!){
      if(!inventoryIds.add(ident(row['id']))||str(row['name']).trim().isEmpty)throw const FormatException('Invalid inventory row');
      row['id']=ident(row['id']);
      row['warehouseId']=str(row['warehouseId']);
      row['currencyCode'] = _projectCurrency(row, 'currencyCode', defaultCurrency);
      final q=numValue(row['quantity']),cost=numValue(row['avgCost']);
      // Only an explicitly verified, representable base-currency quantity
      // from the unified source may be used as live stock without replay.
      var verified=row['quantityUnverified']==false&&row['costUnverified']!=true&&row['quantity']!=null&&row['avgCost']!=null&&
        row['currencyCode']=='ريال'&&cost>=0&&(q!=0||cost==0);
      if(verified){
        try{StockQuantity.ticks(q);}catch(_){verified=false;}
        if(q*cost*100>1000000000000)verified=false;
      }
      row['quantityUnverified']=!verified;
    }
    var missingRefs=0;
    var lineCount=0;
    for(final row in data['ledger']!){
      final id=ident(row['id']);
      if(!ledgerIds.add(id))throw const FormatException('Duplicate ledger identity');
      row['id']=id;
      row['accountId']=str(row['accountId']);
      row['counterpartAccountId']=str(row['counterpartAccountId']);
      row['currency'] = _projectCurrency(row, 'currency', defaultCurrency);
      if (unknownLedger(row['currency']) && row['postingStatus'] != 'draft') {
        row['postingStatus'] = 'historical_unposted';
      }
      row.remove('sourceExchangeRate'); // Derived only from the incoming register field.
      if (row.containsKey('exchangeRate')) {
        final rate = NativeFinancialNumbers.parse(row['exchangeRate'], historical: true);
        if (rate <= 0) {
          if (!_isLegacyZeroRegister(row)) throw const FormatException(_invalidExchangeRate);
          final status = row['postingStatus'] ?? 'posted';
          if (!const ['posted','draft','reversed','historical_unposted'].contains(status)) {
            throw const FormatException('Unsupported document classification');
          }
          // The old Android importer kept this register unposted. Retain its raw
          // rate and source bytes; use one only for the native report projection.
          row['sourceExchangeRate'] = row['exchangeRate'];
          row['exchangeRate'] = 1;
          row['postingStatus'] = 'historical_unposted';
        }
      }
      numValue(row['amount']);numValue(row['rawDain']);numValue(row['rawMadin']);
      if(!accountIds.contains(row['accountId']))missingRefs++;
      if(str(row['counterpartAccountId']).isNotEmpty&&!accountIds.contains(row['counterpartAccountId']))missingRefs++;
      final ls=rows(row['lines']??[]);
      if(row['lineCount'] is num&&row['lineCount']!=ls.length)throw const FormatException('Missing invoice detail rows');
      for (final line in ls) {
        _movementNumbers(line, const [
          'quantity', 'price', 'total', 'discount', 'bonus', 'unitCostAtSale', 'unitNum',
        ]);
      }
      row['lineCount']=ls.length;
      row['lines']=[for(final raw in ls)<String,dynamic>{
        ...raw,
        'inventoryItemId':raw['inventoryItemId']==null?null:str(raw['inventoryItemId']),
        'warehouseId':raw['warehouseId']==null?null:str(raw['warehouseId']),
        'lineKind':raw['lineKind']=='free'?'free':str(raw['inventoryItemId']).isNotEmpty?'item':'free',
      }];
      lineCount+=ls.length;
      // Preserve historical raw amount semantics, never manufacture journal legs.
    }
    final extra=<String,List<Map<String,dynamic>>>{for(final k in [
      'store_trans','trans_details','offers','offer_bill_details','offer_sbill_details',
      'bin','bin_bill_details','bin_bill_details2','alerts'
    ])k:<Map<String,dynamic>>[]};
    // Normalized web IDs are not raw SmartPro numeric IDs. Keep the exact
    // references and flatten only for the existing historical record viewer.
    final transfers=rows(root['stockTransfers']??[]),offers=rows(root['priceOffers']??[]);
    for(var j=0;j<transfers.length;j++){
      final tx=transfers[j],id='unified-transfer-$j';
      extra['store_trans']!.add({...tx,'id':id,'originalId':tx['id'],'normalizedRefs':true,
        'store_id1':tx['fromWarehouseId'],'store_id2':tx['toWarehouseId'],'date':tx['transferDate'],'type':tx['transferType']}..remove('lines'));
      final lines=rows(tx['lines']??[]);
      for(var k=0;k<lines.length;k++){
        final l=lines[k];
        _movementNumbers(l, const ['quantity', 'unitNum']);
        extra['trans_details']!.add({...l,'id':'$id:$k','originalId':l['id'],'bill_id':id,'normalizedRefs':true,
          'prod_id':l['inventoryItemId'],'amount':l['quantity'],'unitnum':l['unitNum'],'exdate':l['expiryDate']});
      }
    }
    for(var j=0;j<offers.length;j++){
      final offer=offers[j],id='unified-offer-$j';
      extra['offers']!.add({...offer,'id':id,'originalId':offer['id'],'per_id':offer['accountId'],
        'date':offer['offerDate'],'type':offer['offerType']}..remove('lines'));
      final lines=rows(offer['lines']??[]);
      for(var k=0;k<lines.length;k++){
        final l=lines[k];
        extra[l['lineKind']=='free'?'offer_sbill_details':'offer_bill_details']!.add({
          ...l,'id':'$id:$k','originalId':l['id'],'bill_id':id,'prod_id':l['inventoryItemId'],
          'amount':l['quantity'],'unitnum':l['unitNum']});
      }
    }
    for(final e in extra.entries){data['source_${e.key}']=e.value;}
    return BackupCandidate(name,str(root['format']),bytes,hash,data,{
      'workspace':{'companyName':str(ws['companyName']),'defaultCurrency':defaultCurrency,
        if(ws.containsKey('businessProfile'))'businessProfile':ws['businessProfile'],
        if(ws.containsKey('userPreferences'))'userPreferences':ws['userPreferences'],
        if(ws.containsKey('referenceDefaults'))'referenceDefaults':ws['referenceDefaults'],
        if(ws.containsKey('cashierSettings'))'cashierSettings':ws['cashierSettings'],
        if(ws.containsKey('closedUntilDate'))'closedUntilDate':LocalWorkspaceSettings.normalizeClosedUntilDate(ws['closedUntilDate'])},
      'invoiceLines':lineCount,'missingReferences':missingRefs,
      'extraCollections':{'stockTransfers':transfers.length,'priceOffers':offers.length},
      'sourceExtraCounts':extra.map((k,v)=>MapEntry(k,v.length)),
      'unifiedTransferEvidence':root['stockTransfers'] is List,
      'unifiedSource':true,'historicalReview':true,
      'erpDataArchivedOnly':root['erpData'] is Map&&(root['erpData'] as Map).isNotEmpty,
    },null,issuedLedgerNumbers:issued);
  }

  // Map only recognized settings into the operational workspace. Original
  // SQLite bytes (including opaque columns) remain in the source archive.
  static Map<String,dynamic> _serverWorkspace(Map<String,dynamic> row) {
    final workspace = <String,dynamic>{
      'companyName': str(row['company_name'], 'نسقو برو'),
      'defaultCurrency': currency(row['default_currency']),
    };
    final closed = row['closed_until_date'];
    if (closed != null) {
      final date = LocalWorkspaceSettings.normalizeClosedUntilDate(closed);
      if (date == null || date != closed) {
        throw const FormatException('Invalid server fiscal lock');
      }
      workspace['closedUntilDate'] = date;
    }
    for (final setting in const {
      'business_profile_json': 'businessProfile',
      'user_preferences_json': 'userPreferences',
      'cashier_settings_json': 'cashierSettings',
      'reference_defaults_json': 'referenceDefaults',
    }.entries) {
      final raw = row[setting.key];
      if (raw == null) continue; // Unconfigured or older schema.
      if (raw is! String) throw const FormatException('Invalid server workspace setting');
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String,dynamic>) {
        throw const FormatException('Invalid server workspace setting');
      }
      if (setting.value == 'businessProfile') LocalBusinessSetup.profile(decoded);
      // References are checked against the restored masters in the transaction.
      workspace[setting.value] = decoded;
    }
    return workspace;
  }

  BackupCandidate _serverSqlite(String name,Uint8List bytes,String hash,Map<String,dynamic> ws,Map<String,List<Map<String,dynamic>>> t,{required bool hasTransfers}){
    _requireWebPurchasePriceCompatibility(t['inventory_items']!, 'default_purchase_price_minor');
    final ls=<String,List<Map<String,dynamic>>>{};
    final entries={for(final e in t['ledger_entries']!)str(e['id']):e};
    final items={for(final i in t['inventory_items']!)str(i['id']):i};
    final computed=<String,num>{};
    // Match the web's getFullWorkspaceBundle movement projection. Do not
    // replace static quantity or certify historically unverified stock.
    for(final l in t['invoice_lines']!){
      final itemId=str(l['inventory_item_id']),e=entries[str(l['entry_id'])];
      if(itemId.isEmpty||e==null||flag(e['deleted'])||str(e['posting_status'])=='draft'||
          str(l['line_kind'])!='item')continue;
      final item=items[itemId];
      final doc=e['doc_type'];
      final kind=str(e['kind']),direction=str(e['direction']);
      final inbound=[3,9,4].contains(doc)||(doc==null&&((kind=='invoice'&&direction=='credit')||(kind=='return'&&direction=='credit')));
      final outbound=[2,7,5].contains(doc)||(doc==null&&((kind=='invoice'&&direction=='debit')||(kind=='return'&&direction=='debit')));
      final c2=numValue(item?['count2'],1),c3=numValue(item?['count3'],1);
      final f2=c2==0?1:c2,f3=c3==0?1:c3;
      final unit=integer(l['unit_num'],1),factor=unit==2?f2:unit==3?f2*f3:1;
      final quantity=numValue(l['quantity'])*factor+numValue(l['bonus']);
      computed[itemId]=(computed[itemId]??0)+(inbound?quantity:outbound?-quantity:0);
    }
    for(final row in t['invoice_lines']!){
      ls.putIfAbsent(str(row['entry_id']),()=>[]).add({
        'lineKind':row['line_kind'],'inventoryItemId':row['inventory_item_id'],'warehouseId':row['warehouse_id'],
        'itemName':row['item_name'],'price':row['price'],'quantity':row['quantity'],'total':row['total'],
        'discount':row['discount'],'bonus':row['bonus'],'unit':row['unit'],'unitNum':row['unit_num'],
        'details':row['details'],'expiryDate':row['expiry_date'],'unitCostAtSale':row['unit_cost_at_sale'],'legacyId':row['legacy_id'],
      });
    }
    final txLines=<String,List<Map<String,dynamic>>>{},offerLines=<String,List<Map<String,dynamic>>>{};
    for(final l in t['stock_transfer_lines']!){
      txLines.putIfAbsent(str(l['transfer_id']),()=>[]).add({'id':l['id'],'inventoryItemId':l['inventory_item_id'],
        'rawProdId':l['raw_prod_id'],'quantity':l['quantity'],'unit':l['unit'],'unitNum':l['unit_num'],
        'details':l['details'],'expiryDate':l['expiry_date'],'legacyId':l['legacy_id']});
    }
    for(final l in t['price_offer_lines']!){
      offerLines.putIfAbsent(str(l['offer_id']),()=>[]).add({'id':l['id'],'lineKind':l['line_kind'],'inventoryItemId':l['inventory_item_id'],
        'rawProdId':l['raw_prod_id'],'price':l['price'],'quantity':l['quantity'],'total':l['total'],'unit':l['unit'],
        'unitNum':l['unit_num'],'details':l['details'],'legacyId':l['legacy_id']});
    }
    if(txLines.keys.any((id)=>!t['stock_transfers']!.any((r)=>str(r['id'])==id))||
       offerLines.keys.any((id)=>!t['price_offers']!.any((r)=>str(r['id'])==id))||
       ls.keys.any((id)=>!entries.containsKey(id)))throw const FormatException('Orphaned document details');
    final serverWs = _serverWorkspace(ws);
    final wsDefaultCurrency = str(serverWs['defaultCurrency'], 'ريال');
    String serverCurrency(Map<String, dynamic> row) =>
        _projectCurrency(row, 'currency', wsDefaultCurrency);
    return _web(name,bytes,hash,{
      'format':'nasqo-unified-sqlite-export-v2','version':2,
      if(hasTransfers)'stockTransfers':t['stock_transfers']!.map((r)=>{'id':r['id'],'fromWarehouseId':r['from_warehouse_id'],
        'toWarehouseId':r['to_warehouse_id'],'rawFromStoreId':r['raw_from_store_id'],'rawToStoreId':r['raw_to_store_id'],
        'details':r['details'],'transferDate':r['transfer_date'],'transferType':r['transfer_type'],
        'legacyId':r['legacy_id'],'lines':txLines[str(r['id'])]??[]}).toList(),
      'priceOffers':t['price_offers']!.map((r)=>{'id':r['id'],'accountId':r['account_id'],'rawAccId':r['raw_acc_id'],
        'name':r['name'],'offerType':r['offer_type'],'dain':r['dain'],'madin':r['madin'],'currency':r['currency'],
        'offerDate':r['offer_date'],'details':r['details'],'bonus':r['bonus'],'discount':r['discount'],
        'legacyId':r['legacy_id'],'lines':offerLines[str(r['id'])]??[]}).toList(),
      'workspace':serverWs,
      'currencies':t['currencies']!.map((r)=>{'id':r['id'],'name':r['name'],'code':r['code'],'symbol':r['symbol'],'ratePrimary':r['rate_primary'],'rateSecondary':r['rate_secondary'],'nameSecondary':r['name_secondary']}).toList(),
      'accountGroups':t['account_groups']!.map((r)=>{'id':r['id'],'name':r['name'],'category':r['category'],'currencyCode':r['currency_code'],'sortOrder':r['sort_order'],'hasBill':flag(r['has_bill']),'isEmployee':flag(r['is_employee']),'legacyId':r['legacy_id']}).toList(),
      'cashboxes':t['cashboxes']!.map((r)=>{'id':r['id'],'name':r['name'],'details':r['details'],'currencyCode':r['currency_code'],'isActive':flag(r['state']),'state':r['state'],'boxType':r['box_type'],'sortOrder':r['sort_order'],'legacyId':r['legacy_id']}).toList(),
      'accounts':t['accounts']!.map((r)=>{'id':r['id'],'name':r['name'],'groupId':r['group_id'],'category':r['category'],'phone':r['phone'],'creditLimit':r['credit_limit'],'currency':serverCurrency(r),'isCashAccount':flag(r['is_cash_account']),'openingBalance':r['opening_balance'],'openingDirection':r['opening_direction'],'note':r['note'],'codeNumber':r['code_number'],'sortOrder':r['sort_order'],'accountImage':r['account_image'],'settlement':flag(r['settlement']),'documentNumberRequired':flag(r['document_number_required']),'messageMethod':r['message_method'],'sendMode':r['send_mode'],'legacyRef':r['legacy_ref']}).toList(),
      'warehouses':t['warehouses']!.map((r)=>{'id':r['id'],'name':r['name'],'details':r['details'],'isDefault':flag(r['is_default']),'codeNumber':r['code_number'],'legacyRef':r['legacy_ref']}).toList(),
      'inventory':t['inventory_items']!.map((r)=>{'id':r['id'],'name':r['name'],'unit':r['unit'],'quantity':r['quantity'],'avgCost':r['avg_cost'],'sellingPrice':r['selling_price'],'sku':r['sku'],'minThreshold':r['min_threshold'],'warehouseId':r['warehouse_id'],'currencyCode':_projectCurrency(r,'currency_code',wsDefaultCurrency),'quantityUnverified':r['quantity_unverified']==null?true:flag(r['quantity_unverified']),'unit2':r['unit2'],'count2':r['count2'],'sprice2':r['sprice2'],'unit3':r['unit3'],'count3':r['count3'],'sprice3':r['sprice3'],'defaultUnit':r['default_unit'],'isActive':r['bstate']!=0,'expiryDate':r['expiry_date'],'legacyId':r['legacy_id'],'legacyRef':r['legacy_ref'],if(flag(r['quantity_unverified'])&&computed.containsKey(str(r['id'])))'computedQuantity':computed[str(r['id'])]}).toList(),
      'ledger':t['ledger_entries']!.map((r)=>{'id':r['id'],'accountId':r['account_id'],'accountName':r['account_name'],'counterpartAccountId':r['counterpart_account_id'],'counterpartAccountName':r['counterpart_account_name'],'cashboxId':r['cashbox_id'],'kind':r['kind'],'typeLabel':r['type_label'],'payment':r['payment'],'direction':r['direction'],'amount':r['amount'],'rawDain':r['raw_dain'],'rawMadin':r['raw_madin'],'settledOnReceipt':flag(r['settled_on_receipt']),'currency':serverCurrency(r),if(r.containsKey('exchange_rate'))'exchangeRate':r['exchange_rate'],'details':r['details'],'documentNumber':r['document_number'],'warehouseId':r['warehouse_id'],'warehouseName':r['warehouse_name'],'invoiceContent':r['invoice_content'],'entryNumber':r['entry_number'],'deleted':flag(r['deleted']),'entryDate':r['entry_date'],'createdAtMs':r['created_at_ms'],'postingStatus':r['posting_status'],'taxAmount':r['tax_amount'],'discount':r['discount'],'docType':r['doc_type'],'sourceOrigin':r['source_origin'],'dueDate':r['due_date'],'expenseCategory':r['expense_category'],'paidAmount':r['paid_amount'],'legacyRef':r['legacy_ref'],'lineCount':(ls[str(r['id'])]??[]).length,'lines':ls[str(r['id'])]??[]}).toList(),
    },sqliteNumbers:_issuedNumbers(t['issued_document_numbers'],ws['id']));
  }

  BackupCandidate _legacy(String name,Uint8List bytes,String hash,Map<String,List<Map<String,dynamic>>> t,{String format='legacy-sqlite'}){
    final cur=<int,String>{};
    for(final r in t['currencies']!){
      final id=integer(r['id']);
      final curName=str(r['name']).trim();
      if(id<=0||curName.isEmpty||curName=='عملة غير معرّفة'||curName.startsWith('عملة غير معرّفة ')||cur.containsKey(id)){
        throw const FormatException('Missing or duplicate legacy currency definition');
      }
      cur[id]=curName;
    }
    final cashIds=t['cboxes']!.map((r)=>integer(r['id'])).toSet();
    var unknownCurrencies=0;
    String resolveLegacyCur(Map<String,dynamic> row,{bool isMovement=false,bool countUnknown=false}){
      final hasCur=row.containsKey('cur')||row.containsKey('cur_id');
      if(!hasCur&&!isMovement){
        return cur[1]??'عملة غير معرّفة (1)';
      }
      final raw1=row['cur'],raw2=row['cur_id'];
      final c1=raw1==null||str(raw1).trim().isEmpty?null:integer(raw1);
      final c2=raw2==null||str(raw2).trim().isEmpty?null:integer(raw2);
      if(c1!=null&&c2!=null&&c1!=c2){
        throw const FormatException('Conflicting legacy currency references');
      }
      final cid=c1??c2;
      final found=cid!=null?cur[cid]:null;
      if(found!=null)return found;
      if(countUnknown)unknownCurrencies++;
      return cid==null?'عملة غير معرّفة':'عملة غير معرّفة ($cid)';
    }
    String category(String group,int type){
      if(group.contains('رأس المال')||group.contains('راس المال')||group.contains('أصول')||group.contains('اصول')||group.contains('سحبيات'))return 'shop';
      if(group.contains('مورد')||group.contains('مشتريات'))return 'purchases';
      if(group.contains('موظف'))return 'employees';
      if(group.contains('مبيعات'))return 'sales';
      if(group.contains('صندوق')||group.contains('حوال'))return 'transfers';
      if(group.contains('مصروف')||group.contains('محل'))return 'shop';
      if(group.contains('عميل')||group.contains('عملاء'))return 'clients';
      return group.isNotEmpty?'shop':const {3:'purchases',4:'employees',5:'shop',6:'transfers'}[type]??'clients';
    }
    final groups={for(final r in t['boxes']!)integer(r['id']):r};
    final accounts=<Map<String,dynamic>>[];
    for(final r in t['customers']!){
      final id=integer(r['id']),type=integer(r['box_id']??r['type'],1),group=groups[type];
      accounts.add({'id':'legacy-acc-$id','name':str(r['name'],'حساب $id'),'category':category(str(group?['name']),type),
        'phone':str(r['phone']).isEmpty?str(r['phon']):str(r['phone']),'creditLimit':numValue(r['lim']),'currency':group!=null?resolveLegacyCur(group):resolveLegacyCur(r),
        'isCashAccount':str(r['name']).contains('نقد')||str(r['name']).contains('صندوق'),'openingBalance':0,'openingDirection':'debit',
        'note':str(r['details']),'codeNumber':id,'sortOrder':id,if(group!=null)'groupId':type});
    }
    final warehouses=t['stores']!.map((r)=> <String,dynamic>{'id':'legacy-wh-${integer(r['id'])}','name':str(r['name']),'details':str(r['details']),'isDefault':integer(r['id'])==1,'codeNumber':integer(r['id'])}).toList();
    final inventory=t['products']!.map((r)=> <String,dynamic>{
      'id':'legacy-prod-${integer(r['id'])}','name':str(r['name']),'unit':str(r['unit'],'حبة'),
      'quantity':0,'quantityUnverified':true,'avgCost':numValue(r['price2']),'sellingPrice':numValue(r['price']),
      'sku':str(r['barcode']),'warehouseId':warehouses.isEmpty?'':warehouses.first['id'],
      'unit2':str(r['unit2']),'count2':numValue(r['count2']),'sprice2':numValue(r['sprice2']),
      'unit3':str(r['unit3']),'count3':numValue(r['count3']),'sprice3':numValue(r['sprice3']),
      'defaultUnit':integer(r['defunit'],1),'currencyCode':resolveLegacyCur(r),'legacyId':integer(r['id']),
      'isActive':integer(r['bstate'],1)!=0,'expiryDate':str(r['exdate']),
    }).toList();
    final names={for(final a in accounts)a['id']:a['name']};
    final prodNames={for(final a in inventory)a['id']:a['name']};
    final prodSkus={for(final a in inventory)a['id']:a['sku']};
    final whNames={for(final w in warehouses)w['id']:w['name']};
    final detail=<int,List<Map<String,dynamic>>>{};
    final billSummaries=<int,List<String>>{};
    for(final n in ['bill_details','bill_details2']){
      for(final r in t[n]!){
        final bill=integer(r['bill_id']),pid='legacy-prod-${integer(r['prod_id'])}';
        final isItem=n=='bill_details';
        final wh='legacy-wh-${integer(r['store_id'])}';
        final rawDescription=str(r['details']).trim();
        final name=isItem?(prodNames[pid]??rawDescription):rawDescription.isEmpty?'بند حر':rawDescription;
        if(isItem&&prodNames.containsKey(pid)){
          final summary=billSummaries.putIfAbsent(bill,()=> <String>[]);
          final qty=str(r['amount']).trim(),unit=str(r['unit']).trim();
          if(summary.length<8)summary.add("${prodNames[pid]} (${qty.isEmpty?'1':qty}${unit.isEmpty?'':' $unit'})");
        }
        detail.putIfAbsent(bill,()=>[]).add({'lineKind':isItem?'item':'free',
          if(isItem)'inventoryItemId':pid,'itemName':name,
          if(isItem)'warehouseId':wh,if(isItem)'warehouseName':whNames[wh]??'',
          if(isItem)'sku':prodSkus[pid]??'','price':numValue(r['price']),
          'quantity':numValue(r['amount']),'total':numValue(r['total']),'discount':numValue(r['discount']),
          'bonus':numValue(r['bonus']),'unit':str(r['unit']),'unitNum':isItem?integer(r['unitnum'],1):1,'details':str(r['details']),'expiryDate':isItem?str(r['exdate']):'','legacyId':r['id']});
      }
    }
    final ledger=<Map<String,dynamic>>[];
    var ambiguous=0,missing=0;
    final seenMoves=<int>{};
    final votes=<String,Map<String,int>>{};
    final moves=t['input_move']!.isNotEmpty?t['input_move']!:t['bounds']!;
    for(final r in moves){
      final id=integer(r['id']),aid='legacy-acc-${integer(r['per_id']??r['acc_id'])}';
      if(!seenMoves.add(id))throw const FormatException('Duplicate movement');
      final d=numValue(r['dain']),c=numValue(r['madin']);
      final moveCurrency=resolveLegacyCur(r,isMovement:true,countUnknown:true);
      if(d>0&&c>0&&(d-c).abs()>=0.01)ambiguous++;
      if(!names.containsKey(aid))missing++;
      final doc=integer(r['bill_type']??r['doc_type'],1);
      final kind=[2,3,7,9].contains(doc)?'invoice':[4,5].contains(doc)?'return':'voucher';
      final settled=d>0&&c>0&&(d-c).abs()<0.01;
      final typeLabel=<int,String>{
        2:settled?'فاتورة بيع نقدي':'فاتورة بيع آجل',
        3:settled?'ف.ش.نقدي':'فاتورة شراء آجلة',
        4:'مردود مبيعات',5:'مردود مشتريات',
        7:settled?'فاتورة بيع حر نقدي':'فاتورة بيع حرة',
        9:settled?'فاتورة شراء حر نقدي':'فاتورة شراء حرة',
      }[doc]??(doc==1?(d>0?'عليه (سند)':'له (سند)'):'سند تاريخي');
      final cb=integer(r['cboxid']);
      final billLines=detail[id]??<Map<String,dynamic>>[];
      String wh='';
      for(final line in billLines){
        final store=str(line['warehouseId']),item=str(line['inventoryItemId']);
        if(!whNames.containsKey(store)||!prodNames.containsKey(item))continue;
        if(wh.isEmpty)wh=store;
        final v=votes.putIfAbsent(item,()=> <String,int>{});v[store]=(v[store]??0)+1;
      }
      final year=integer(r['year']),month=integer(r['month']),day=integer(r['day']);
      String date=str(r['date']);
      if(date.isEmpty&&year>1900&&month>=1&&month<=12&&day>=1&&day<=31){
        date='$year-${month.toString().padLeft(2,'0')}-${day.toString().padLeft(2,'0')}';
      }
      final nd=str(r['ndate']);
      if(date.isEmpty&&RegExp(r'^[0-9]{8}$').hasMatch(nd)&&nd!='00000000')date='${nd.substring(0,4)}-${nd.substring(4,6)}-${nd.substring(6,8)}';
      final rawDetails=str(r['details']);
      final displayDetails=rawDetails.trim().isNotEmpty?rawDetails:(billSummaries[id]??<String>[]).join('\n');
      final stamp=DateTime.tryParse('${date}T00:00:00Z');
      ledger.add({'id':'legacy-ent-$id','accountId':aid,'accountName':names[aid]??'حساب غير مرتبط',
        'counterpartAccountId':'','counterpartAccountName':'','kind':kind,'typeLabel':typeLabel,'payment':d==0&&c==0?'balance':settled||(doc==1&&cb>0&&(d==0||c==0))?'cash':'credit',if(cashIds.contains(cb))'cashboxId':cb,
        'direction':settled?([1,2,5,7].contains(doc)?'debit':'credit'):(d>=c?'debit':'credit'),
        'amount':settled?d:d>=c?d:c,'rawDain':d,'rawMadin':c,'settledOnReceipt':settled,'currency':moveCurrency,
        'legacyCurrencyId':(r['cur']??r['cur_id'])==null||str(r['cur']??r['cur_id']).trim().isEmpty?0:integer(r['cur']??r['cur_id']),'discount':numValue(r['discount']),'bonus':numValue(r['bonus']),
        'sender':str(r['sender']),'receiver':str(r['recever']),'companyName':str(r['comp']),'legacyId':id,
        'exchangeRate':numValue(r['curprice'],1)==0?1:numValue(r['curprice'],1),'details':displayDetails,'documentNumber':str(r['bill']),
        'sourceReference':str(r['ref']),if(r['discount_amount']!=null)'headerDiscount':numValue(r['discount_amount']),
        'warehouseId':wh,'warehouseName':whNames[wh]??'','invoiceContent':[7,9].contains(doc)?'free':kind=='voucher'?'none':'items',
        'entryNumber':id,'entryDate':date,'createdAtMs':stamp==null?0:stamp.millisecondsSinceEpoch+id,
        'deleted':false,'docType':doc,'sourceOrigin':'legacy_sqlite','postingStatus':'historical_unposted','lineCount':billLines.length,'lines':billLines});
    }
    for(final item in inventory){
      final v=votes[item['id']];
      if(v!=null&&v.isNotEmpty){
        final sorted=v.entries.toList()..sort((a,b){final d=b.value.compareTo(a.value);return d==0?a.key.compareTo(b.key):d;});
        item['warehouseId']=sorted.first.key;
        item['legacyWarehouseCount']=v.length;
      }
    }
    LegacyStockProjection.attach(inventory,ledger);
    final data=<String,List<Map<String,dynamic>>>{
      'accounts':accounts,'warehouses':warehouses,'inventory':inventory,'ledger':ledger,
      'currencies':t['currencies']!.map((r)=><String,dynamic>{'id':integer(r['id']),'code':r['name'],'name':r['name'],'symbol':r['sympol'],'ratePrimary':numValue(r['amount'],1),'rateSecondary':numValue(r['amount2'],1),'nameSecondary':str(r['name2'])}).toList(),
      'accountGroups':groups.entries.map((e)=><String,dynamic>{'id':e.key,'name':str(e.value['name']),'category':category(str(e.value['name']),e.key),'currencyCode':resolveLegacyCur(e.value),'sortOrder':integer(e.value['ord'],e.key),'hasBill':flag(e.value['hasbill']??e.value['has_bill']),'isEmployee':flag(e.value['isemp']??e.value['is_emp']),'legacyId':e.key}).toList(),
      'cashboxes':t['cboxes']!.map((r)=><String,dynamic>{'id':integer(r['id']),'name':str(r['name']),'details':str(r['details']),'currencyCode':resolveLegacyCur(r),'isActive':integer(r['state'],1)==1,'state':integer(r['state'],1),'boxType':integer(r['type'],1),'sortOrder':integer(r['ord']),'legacyId':r['id']}).toList(),
    };
    // Preserve the source tables as structured historical records too. No raw
    // SQL is executed, and binary/unknown fields remain in the exact source file.
    for(final table in ['store_trans','trans_details','offers','offer_bill_details','offer_sbill_details','bin','bin_bill_details','bin_bill_details2','alerts']){
      data['source_$table']=[for(final row in t[table]??<Map<String,dynamic>>[])<String,dynamic>{
        for(final e in row.entries)if(e.value==null||e.value is String||e.value is num)e.key:e.value,
      }];
    }
    for (final row in data['source_trans_details']!) {
      _movementNumbers(row, const ['amount', 'unitnum']);
    }
    return BackupCandidate(name,format,bytes,hash,data,{
      'workspace':{'companyName':'مراجعة النسخة القديمة','defaultCurrency':cur.values.isEmpty?'ريال':cur.values.first},
      'invoiceLines':detail.values.fold<int>(0,(s,l)=>s+l.length),'ambiguousMoves':ambiguous,'missingReferences':missing,
      'unknownCurrencies':unknownCurrencies,'orphanDetailBills':detail.keys.where((id)=>!seenMoves.contains(id)).length,
      'sourceExtraCounts':{for(final n in ['store_trans','trans_details','offers','offer_bill_details','offer_sbill_details','bin','bin_bill_details','bin_bill_details2','alerts'])n:t[n]?.length??0},
      'historicalReview':true,'stockUnverified':true,'legacyDetailsVersion':1,
    },null);
  }

  Future<void> restoreNative(BackupCandidate candidate,{String? replacementSha,bool prepareForUse=false})async{
    if(candidate.nativeTables==null||sha256.convert(candidate.bytes).toString()!=candidate.sha)throw ArgumentError('Not an intact native backup');
    // Reinspect a private copy of the exact verified bytes, including native
    // SQLite backups. Never trust mutable preview rows or reopen the source path.
    final dir=await Directory.systemTemp.createTemp('nasqo-native-restore-');
    late final Map<String,List<Map<String,dynamic>>> data;
    try{
      final file=await File('${dir.path}/verified.back').writeAsBytes(candidate.bytes,flush:true);
      final verified=await _inspectUncompressed(file,candidate.name);
      if(!verified.native||verified.sha!=candidate.sha)throw const FormatException('Native backup verification failed');
      data=verified.nativeTables!;
    }finally{await dir.delete(recursive:true);}
    // Never use the local replacement workflow to enroll a different
    // synchronized database or restore acknowledged remote history.
    // An archive is never authorization to enroll this installation.
    if(data['erp_state']!.any((r)=>r['stateKey']=='sync_workspace_binding') ||
        replacementSha!=null && (
        data['sync_outbox']!.any((r)=>r['acknowledged_at']!=null||r['server_revision']!=null)||
        ['sync_state','sync_inbox','sync_conflicts'].any((n)=>data[n]!.isNotEmpty))){
      throw StateError('لا يمكن استبدال قاعدة العمل المحلية بنسخة مرتبطة بمزامنة سابقة');
    }
    // Preserve the restore error contract before the v11 SQL trigger fires.
    for (final item in data['inventory_items']!) {
      UnassignedCatalog.checkBalance(item);
    }
    StockInvoiceCommands.validateRestoredPostings(data);
    final db=await local.database;
    await db.transaction((txn)async{
      await prepareRestoreDestination(txn,replacementSha:replacementSha);
      await txn.delete('erp_state');
      for(final n in tables){
        final expected=(await txn.rawQuery('PRAGMA table_info("$n")')).map((r)=>r['name'] as String).toSet();
        final dataRows=data[n]!;
        // Original stock documents precede all returns, including after export sorting.
        final ordered=n=='stock_posting_documents'?[...dataRows.where((r)=>r['original_id']==null&&r['return_original_id']==null),...dataRows.where((r)=>r['original_id']!=null||r['return_original_id']!=null)]:dataRows;
        for(final row in ordered){
          if(row.keys.toSet().difference(expected).isNotEmpty||!row.keys.toSet().containsAll(expected))throw const FormatException('Native column mismatch');
          if(row.values.any((v)=>v!=null&&v is! String&&v is! num))throw const FormatException('Invalid native field type');
          await txn.insert(n,row,conflictAlgorithm:ConflictAlgorithm.abort);
        }
      }
      final integrity=await txn.rawQuery('PRAGMA integrity_check');
      if(integrity.length!=1||integrity.single.values.single!='ok')throw StateError('SQLite integrity verification failed');
      final fk=await txn.rawQuery('PRAGMA foreign_key_check');
      if(fk.isNotEmpty)throw StateError('Foreign key verification failed');
      // A standalone journal need not have a ledger row. When there is a
      // source document it must agree with the journal and every account.
      final invalidJournals = await txn.rawQuery('''
        SELECT j.id FROM journal_entries j
        LEFT JOIN journal_lines l ON l.journal_id = j.id
        LEFT JOIN accounts a ON a.id = l.account_id
        LEFT JOIN ledger_entries e ON e.id = j.id
        GROUP BY j.id
        HAVING COUNT(DISTINCT l.account_id) < 2
          OR COALESCE(SUM(l.debit_minor), 0) != COALESCE(SUM(l.credit_minor), 0)
          OR COALESCE(SUM(l.debit_minor), 0) <= 0
          OR j.currency NOT IN ('sar', 'usd', 'eur', 'currency2')
          OR MAX(a.currency <> j.currency) = 1
          OR (e.id IS NOT NULL AND (e.currency <> j.currency OR e.postingStatus IN ('draft', 'historical_unposted')))
        LIMIT 1
      ''');
      if (invalidJournals.isNotEmpty) throw StateError('Invalid native journal');
      final orphan=await txn.rawQuery('SELECT l.id FROM ledger_entries l LEFT JOIN accounts a ON a.id=l.accountId WHERE a.id IS NULL LIMIT 1');
      if(orphan.isNotEmpty)throw StateError('Ledger account missing');
      final orphanStock=await txn.rawQuery("""SELECT 1 FROM inventory_items i
        LEFT JOIN warehouses w ON w.id=i.warehouseId
        WHERE i.warehouseId<>'' AND w.id IS NULL LIMIT 1""");
      if(orphanStock.isNotEmpty)throw StateError('Warehouse missing');
      await UnassignedCatalog.validateAll(txn);
      final sources=await txn.query('legacy_operational_source');
      final chunks=await txn.query('legacy_operational_chunks',orderBy:'ordinal');
      if(sources.isNotEmpty){
        _originalBytes(sources.single,chunks);
      }else if(chunks.isNotEmpty||(await txn.query('legacy_operational_rows',limit:1)).isNotEmpty||(await txn.query('legacy_unverified_stock',limit:1)).isNotEmpty||(await txn.query('legacy_stock_openings',limit:1)).isNotEmpty){throw StateError('Missing imported source metadata');}
      final invalidOpenings=await txn.rawQuery('''SELECT o.item_id FROM legacy_stock_openings o LEFT JOIN inventory_items i ON i.id=o.item_id LEFT JOIN legacy_operational_rows r ON r.collection='inventory' AND r.record_id=o.source_item_id LEFT JOIN legacy_unverified_stock u ON u.item_id=o.item_id WHERE i.warehouseId<>o.warehouse_id OR r.record_id IS NULL OR u.item_id IS NOT NULL OR (o.ledger_id IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM journal_lines j WHERE j.journal_id=o.ledger_id AND j.account_id=o.inventory_account_id AND j.debit_minor=o.value_minor AND j.credit_minor=0) OR NOT EXISTS(SELECT 1 FROM journal_lines j WHERE j.journal_id=o.ledger_id AND j.account_id=o.offset_account_id AND j.credit_minor=o.value_minor AND j.debit_minor=0))) LIMIT 1''');
      if(invalidOpenings.isNotEmpty)throw StateError('Invalid stock opening audit');
      await StockQuantityApprovalState.validate(txn);
      await AutomaticStockBaseline.validate(txn);
      await InventoryLocations.validate(txn);
      await LocalWorkspaceSettings.requireReadable(txn);
      await txn.delete('backup_review_active');
      if(prepareForUse)await LocalWorkspaceReadiness.prepare(txn,local);
    });
  }

  Future<void> openReview(BackupCandidate candidate)async{
    if(candidate.native)throw ArgumentError('Use native restore');
    final db=await local.database;
    await db.transaction((txn)async{
      final old=await txn.query('backup_review_sources',where:'sha = ?',whereArgs:[candidate.sha]);
      if(old.isEmpty){
        await txn.insert('backup_review_sources',{'sha':candidate.sha,'file_name':candidate.name,'source_format':candidate.format,'meta_json':jsonEncode(candidate.meta)});
        final batch=txn.batch();
        for(final c in candidate.collections.entries){
          for(var i=0;i<c.value.length;i++){
            final value=jsonEncode(c.value[i]);
            if(utf8.encode(value).length>512*1024)throw const FormatException('Individual archived record too large');
            batch.insert('backup_review_rows',{'sha':candidate.sha,'collection':c.key,'ordinal':i,'row_json':value});
          }
        }
        for(var i=0;i<candidate.bytes.length;i+=65536){
          final end=i+65536<candidate.bytes.length?i+65536:candidate.bytes.length;
          batch.insert('backup_review_chunks',{'sha':candidate.sha,'ordinal':i~/65536,'data':candidate.bytes.sublist(i,end)});
        }
        await batch.commit(noResult:true);
      }
      await txn.insert('backup_review_active',{'singleton':1,'sha':candidate.sha},conflictAlgorithm:ConflictAlgorithm.replace);
    });
  }
  /// On-device diagnostics for the selected source, not an accounting
  /// certification. Never modify records or infer opening balances here.
  Future<Map<String,dynamic>> reviewReadiness() async {
    final db=await local.database;
    return db.transaction((txn) async {
      final active=await txn.query('backup_review_active',limit:1);
      if(active.length!=1)throw StateError('No selected backup');
      final hash=active.single['sha'] as String;
      final source=(await txn.query('backup_review_sources',where:'sha = ?',whereArgs:[hash])).single;
      final meta=object(jsonDecode(source['meta_json'] as String));
      final data=<String,List<Map<String,dynamic>>>{};
      for(final key in collections){
        final stored=await txn.query('backup_review_rows',columns:['row_json'],
          where:'sha = ? AND collection = ?',whereArgs:[hash,key],orderBy:'ordinal');
        data[key]=stored.map((r)=>object(jsonDecode(r['row_json'] as String))).toList();
      }
      final counts=data.map((k,v)=>MapEntry(k,v.length));
      final issues=<String,int>{};
      void add(String key,[int count=1]){if(count>0)issues[key]=(issues[key]??0)+count;}
      Set<String> identifiers(String collection){
        final ids=<String>{};
        for(final row in data[collection]!){
          final value=str(row['id']);
          if(value.isEmpty||!ids.add(value))add('invalidIdentifiers');
        }
        return ids;
      }
      final accounts=identifiers('accounts');
      final warehouses=identifiers('warehouses');
      final inventory=identifiers('inventory');
      final groups=identifiers('accountGroups');
      final cashboxes=identifiers('cashboxes');
      identifiers('ledger');
      identifiers('currencies');
      final currencies=<String>{
        for(final row in data['currencies']!) if(str(row['name']).isNotEmpty)str(row['name']),
        for(final row in data['currencies']!) if(str(row['code']).isNotEmpty)str(row['code']),
      };
      bool knownCurrency(Object? value)=>currencies.contains(str(value));
      bool finite(Object? value){
        if(value is num)return value.isFinite&&value.abs()<=9007199254740991;
        return false;
      }
      bool missing(Object? value,Set<String> ids)=>str(value).isNotEmpty&&!ids.contains(str(value));
      for(final row in data['accounts']!){
        if(missing(row['groupId'],groups))add('missingGroup');
        if(!knownCurrency(row['currency']))add('unknownCurrency');
        if(!finite(row['openingBalance'])||!finite(row['creditLimit'])||
          !['debit','credit'].contains(row['openingDirection']))add('invalidOpening');
      }
      for(final row in data['inventory']!){
        if(str(row['warehouseId']).isEmpty||missing(row['warehouseId'],warehouses))add('missingWarehouse');
        if(flag(row['quantityUnverified']))add('unverifiedInventory');
        if(!finite(row['quantity'])||!finite(row['avgCost'])||
            (row['quantity'] is num&&(row['quantity'] as num)<0)||
            (row['avgCost'] is num&&(row['avgCost'] as num)<0))add('invalidInventory');
        if(row['currencyCode']!=null&&!knownCurrency(row['currencyCode']))add('unknownCurrency');
      }
      var invoiceLines=0,financialMoves=0;
      for(final row in data['ledger']!){
        if(!accounts.contains(str(row['accountId']))||missing(row['counterpartAccountId'],accounts))add('missingAccount');
        if(missing(row['cashboxId'],cashboxes))add('missingCashbox');
        if(missing(row['warehouseId'],warehouses))add('missingWarehouse');
        if(!knownCurrency(row['currency']))add('unknownCurrency');
        if(!finite(row['amount'])||!finite(row['exchangeRate'])||
            (row['exchangeRate'] is num&&(row['exchangeRate'] as num)<=0))add('invalidFinancialValue');
        final d=row['rawDain'],m=row['rawMadin'];
        if(d is num&&m is num&&d>0&&m>0&&!flag(row['settledOnReceipt']))add('ambiguousSides');
        final lines=rows(row['lines']??[]);
        invoiceLines+=lines.length;
        if((row['lineCount'] is num&&row['lineCount']!=lines.length)||
            (str(row['invoiceContent'])=='items'&&lines.isEmpty))add('missingInvoiceLines');
        for(final line in lines){
          if(missing(line['inventoryItemId'],inventory))add('missingItem');
          if(missing(line['warehouseId'],warehouses))add('missingWarehouse');
          if(!finite(line['quantity'])||!finite(line['price'])||!finite(line['total']))add('invalidLine');
        }
        if(!flag(row['deleted'])&&str(row['postingStatus'])!='draft'&&
          !['quote','order'].contains(row['kind'])){
          financialMoves++;
        }
      }
      // Even a clean projection is not evidence that a historical double-entry
      // journal, stock valuation, and the web balances have been reconciled.
      final liveCounts=<String,int>{};
      for(final table in ['accounts','warehouses','inventory_items','ledger_entries','journal_entries','sync_outbox']){
        liveCounts[table]=Sqflite.firstIntValue(await txn.rawQuery('SELECT COUNT(*) FROM "$table"'))??0;
      }
      final rawMeta=meta['extraCollections'];
      final extra=rawMeta is Map?Map<String,dynamic>.from(rawMeta):<String,dynamic>{};
      return {'format':source['source_format'],'counts':counts,'invoiceLines':invoiceLines,
        'financialMoves':financialMoves,'issues':issues,'liveCounts':liveCounts,
        'extraCollections':extra,'sourceMissingReferences':integer(meta['missingReferences']),
        'sourceAmbiguousMoves':integer(meta['ambiguousMoves']),
        'journalReconciled':false,'readyForActivation':false};
    });
  }

  Future<bool> isReview()async{
    final db=await local.database;
    return (await db.query('backup_review_active',limit:1)).isNotEmpty;
  }
  Future<void> closeReview()async{
    final db=await local.database;
    await db.delete('backup_review_active');
  }
  Future<Uint8List?> exportReviewSource()async{
    final db=await local.database;
    return db.transaction((txn)async{
      final active=await txn.query('backup_review_active',limit:1);
      if(active.isEmpty)return null;
      final hash=active.single['sha'] as String;
      final chunks=await txn.query('backup_review_chunks',where:'sha = ?',whereArgs:[hash],orderBy:'ordinal');
      final out=BytesBuilder(copy:false);
      for(final row in chunks){out.add(row['data'] as Uint8List);}
      final bytes=out.takeBytes();
      if(sha256.convert(bytes).toString()!=hash)throw StateError('Stored archive checksum mismatch');
      return bytes;
    });
  }

  static Future<Map<String,dynamic>?> reviewSnapshot(DatabaseExecutor txn)async{
    final active=await txn.query('backup_review_active',limit:1);
    if(active.isEmpty)return null;
    final hash=active.single['sha'] as String;
    final source=(await txn.query('backup_review_sources',where:'sha = ?',whereArgs:[hash])).single;
    final meta=object(jsonDecode(source['meta_json'] as String));
    final recovered=await _reviewSourceDetails(txn,source,meta);
    final data=<String,dynamic>{};
    for(final key in collections){
      final rr=await txn.query('backup_review_rows',where:'sha = ? AND collection = ?',whereArgs:[hash,key],orderBy:'ordinal');
      data[key]=rr.map((r){
        final row=object(jsonDecode(r['row_json'] as String));
        // Owner IDs are local review identifiers only.
        if(['accounts','warehouses','inventory','ledger'].contains(key))row['ownerId']='local-erp-workspace';
        if(key=='accounts'){
          row.addAll({'accountImage':row['accountImage']??'1','sortOrder':row['sortOrder']??row['codeNumber']??0,
            'settlement':row['settlement']??false,'documentNumberRequired':row['documentNumberRequired']??false,
            'messageMethod':row['messageMethod']??'sms','sendMode':row['sendMode']??'never'});
        }
        if(key=='inventory'&&row['quantityUnverified']==true&&
            ['legacy-sqlite','legacy-sql',...knownFormats].contains(source['source_format'])){
          // Review retains the source's price in avgCost. Expose its explicit
          // reference meaning without changing the archive or approving stock.
          row['legacyCatalogCost']??=numValue(row['avgCost']);
        }
        if(key=='ledger'){
          LegacySourceDetails.overlay(row,Map<String,dynamic>.from(row),recovered[row['id']]);
          row.remove('lines');
          row['counterpartAccountId']??='';
          row['counterpartAccountName']??='';
          row['details']??='';
          row['documentNumber']??='';
          row['warehouseId']??='';
          row['warehouseName']??='';
        }
        // Imported source bytes remain exact. Only known presentation fields
        // are exposed to JavaScript; arbitrary object keys never cross the bridge.
        const allowed=<String,Set<String>>{
          'accounts':{'id','ownerId','groupId','name','category','phone','creditLimit','currency','isCashAccount',
            'accountImage','sortOrder','settlement','documentNumberRequired','messageMethod','sendMode','note','openingBalance','openingDirection','codeNumber','legacyRef'},
          'warehouses':{'id','ownerId','name','details','isDefault','codeNumber','legacyRef'},
          'inventory':{'id','ownerId','name','unit','quantity','avgCost','legacyCatalogCost','catalogReferenceCost','sellingPrice','minThreshold','sku','unit2','count2','sprice2','unit3','count3','sprice3','defaultUnit','currencyCode','isActive','expiryDate','legacyId','warehouseId','computedQuantity','quantityUnverified','legacyRef'},
          'ledger':{'id','ownerId','accountId','accountName','counterpartAccountId','counterpartAccountName','cashboxId','kind','typeLabel','payment','direction','amount','rawDain','rawMadin','settledOnReceipt','currency','exchangeRate','taxAmount','discount','details','documentNumber','sourceReference','headerDiscount','warehouseId','warehouseName','invoiceContent','entryNumber','deleted','entryDate','dueDate','expenseCategory','sourceOrigin','postingStatus','paidAmount','docType','lineCount','createdAtMs','legacyRef'},
          'currencies':{'id','name','code','symbol','ratePrimary','rateSecondary','nameSecondary','legacyId'},
          'accountGroups':{'id','name','category','currencyCode','hasBill','isEmployee','sortOrder','legacyId'},
          'cashboxes':{'id','name','details','currencyCode','state','boxType','sortOrder','isActive','legacyId'},
        };
        row.removeWhere((k,v)=>!allowed[key]!.contains(k)||v is Map||v is List);
        row.removeWhere((k,v)=>v==null);
        return row;
      }).toList();
    }
    if(['legacy-sqlite','legacy-sql'].contains(source['source_format'])){
      // Also repair review archives created before stock projection was added.
      final raw=await txn.query('backup_review_rows',where:'sha = ? AND collection = ?',whereArgs:[hash,'ledger']);
      LegacyStockProjection.attach((data['inventory'] as List).cast<Map<String,dynamic>>(),raw.map((r)=>object(jsonDecode(r['row_json'] as String))));
    }
    final ws=object(meta['workspace']);
    return {...data,'workspaceId':'local-erp-workspace','userEmail':'offline@nasqo.local',
      'workspace':{'id':'local-erp-workspace','ownerId':'local-erp-workspace','companyName':str(ws['companyName']),
        'defaultCurrency':str(ws['defaultCurrency'],'ريال'),'whatsappProvider':'nasqo','whatsappInstantEnabled':false,'whatsappPhone':''},
      'capabilities':{'offlineReady':true,'readOnlyFinancial':true,'filePickerSupported':true,
        'printingSupported':true,'pdfExportSupported':true,'googleDriveConfigured':false,'whatsappShareSupported':true},
      'snapshotVersion':1,'activeCurrency':str(ws['defaultCurrency'],'ريال'),'backupReview':true};
  }
  static Future<Map<String,dynamic>?> reviewInvoice(DatabaseExecutor txn,String id)async{
    final active=await txn.query('backup_review_active',limit:1);
    if(active.isEmpty)return null;
    final hash=active.single['sha'] as String;
    final source=(await txn.query('backup_review_sources',where:'sha = ?',whereArgs:[hash])).single;
    final recovered=await _reviewSourceDetails(txn,source,object(jsonDecode(source['meta_json'] as String)));
    final rr=await txn.query('backup_review_rows',where:'sha = ? AND collection = ?',whereArgs:[hash,'ledger'],orderBy:'ordinal');
    for(final row in rr){
      final entry=object(jsonDecode(row['row_json'] as String));
      if(entry['id']!=id)continue;
      LegacySourceDetails.overlay(entry,Map<String,dynamic>.from(entry),recovered[id]);
      final raw=rows(entry.remove('lines')??[]);
      return {'entry':entry,'lines':[for(var i=0;i<raw.length;i++){'id':i+1,'sku':'','warehouseName':'','expiryDate':'',...raw[i]}]};
    }
    throw StateError('Archived invoice not found');
  }

  static Future<Map<String,Map<String,dynamic>>> _reviewSourceDetails(DatabaseExecutor txn,
    Map<String,Object?> source,Map<String,dynamic> meta)async{
    if(!['legacy-sqlite','legacy-sql'].contains(source['source_format'])||
        meta['legacyDetailsVersion']==LegacySourceDetails.version)return {};
    final hash=source['sha'] as String;
    return LegacySourceDetails.load(hash,()async{
      final chunks=await txn.query('backup_review_chunks',where:'sha = ?',whereArgs:[hash],orderBy:'ordinal');
      final bytes=BytesBuilder(copy:false);
      for(var i=0;i<chunks.length;i++){
        if(chunks[i]['ordinal']!=i)throw StateError('Source chunk missing');
        bytes.add((chunks[i]['data'] as List).cast<int>());
      }
      return bytes.takeBytes();
    });
  }
}
