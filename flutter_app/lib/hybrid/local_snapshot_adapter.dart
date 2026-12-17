import '../services/local_document_lifecycle.dart';
import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import '../models/erp_models.dart';
import '../services/local_database.dart';
import '../services/firebase_sync_auth.dart';
import '../services/local_backup_restore.dart';
import '../services/legacy_operational_restore.dart';
import '../services/stock_quantity.dart';
import '../services/local_workspace_settings.dart';
import '../services/local_invoice_roles.dart';
import '../services/local_master_catalog.dart';
import '../services/local_erp_records.dart';
import '../services/local_workspace_readiness.dart';
import '../services/inventory_locations.dart';
import '../services/local_stock_catalog.dart';
import '../services/stock_transfer_commands.dart';

/// Adapts the existing on-device SQLite schema to the React Hybrid snapshot.
/// No network calls, no automatic import, no fabricated customer/invoice rows.
class HybridLocalSnapshotAdapter {
  static const String workspaceId = 'local-erp-workspace';

  static Future<Map<String, dynamic>> readFromDevice({bool prepareForUse=false}) async {
    final local=LocalDatabase.instance;
    final db=await local.database;
    return db.transaction((txn)async{
      if(prepareForUse)await LocalWorkspaceReadiness.prepare(txn,local);
      return readInTransaction(txn,local);
    });
  }

  static Future<Map<String,dynamic>> readInTransaction(Transaction txn,LocalDatabase local)async{
      final review=await LocalBackupRestore.reviewSnapshot(txn);
      if(review!=null)return review;
      final snapshot=await local.loadSnapshot(executor:txn);
      final data=fromSnapshot(snapshot);
      final ledger=(data['ledger'] as List).cast<Map<String,dynamic>>();
      final byId={for(final entry in ledger) entry['id']:entry};
      for(final row in await txn.rawQuery('SELECT ledger_id, COUNT(*) AS n FROM invoice_lines GROUP BY ledger_id')){
        final entry=byId[row['ledger_id']];
        if(entry!=null)entry['lineCount']=row['n'];
      }
      for(final row in snapshot.journalLines){
        final entry=byId[row['journal_id']];
        if(entry==null) continue;
        final lines=entry.putIfAbsent('journalLines',()=> <Map<String,dynamic>>[]) as List;
        lines.add({'accountId':row['account_id'],'debitMinor':row['debit_minor'],'creditMinor':row['credit_minor']});
      }
      // Only locally posted free invoices have an explicit two-account
      // contract. Archived rows can have different tax/expense semantics.
      for (final row in await txn.rawQuery('''
        SELECT e.id FROM ledger_entries e
        JOIN journal_entries j ON j.id=e.id AND j.currency=e.currency
        WHERE e.kind='invoice' AND e.invoiceContent='free'
          AND NOT EXISTS (SELECT 1 FROM legacy_operational_rows r
                          WHERE r.collection='ledger' AND r.record_id=e.id)
      ''')) {
        final entry = byId[row['id']];
        if (entry != null) _attachStatement(entry);
      }
      final originals=<String,String>{};
      final returned=<String,Map<String,int>>{};
      final originalLines=<String,List<Map<String,dynamic>>>{};
      for(final row in await txn.rawQuery('''
        SELECT d.*, j.currency AS journal_currency FROM stock_posting_documents d
        LEFT JOIN ledger_entries e ON e.id=d.id
        LEFT JOIN journal_entries j ON j.id=d.id AND j.currency=e.currency
      ''')){
        final entry=byId[row['id']];
        if(entry==null) continue;
        final info=jsonDecode(row['document_json'] as String) as Map<String,dynamic>;
        entry['stockPosting']=true;
        entry['taxAmount']=(info['taxMinor'] as int)/100;
        entry['netBeforeTax']=(info['netMinor'] as int)/100;
        entry['stockSale']=info['sale']==true;
        if(info['cashSettlementAccountId']!=null)entry['settledOnReceipt']=true;
        final original=row['original_id']??row['return_original_id'];
        if(original is String){
          entry['originalInvoiceId']=original;
          if(row['original_id']!=null) originals[original]=row['id'] as String;
        }
        if (row['journal_currency'] != null && info['currency'] == row['journal_currency']) {
          _attachStatement(entry, stock: info);
        }
      }
      for(final item in originals.entries){
        final original=byId[item.key];
        if(original!=null) original['returnedById']=item.value;
      }
      for(final row in await txn.query('stock_posting_lines')){
        final entry=byId[row['document_id']];
        if(entry==null) continue;
        final line=jsonDecode(row['line_json'] as String) as Map<String,dynamic>;
        entry['stockCostMinor']=((entry['stockCostMinor'] as int?)??0)+(line['cost_minor'] as int);
        final original=entry['originalInvoiceId'];
        final item=row['item_id'] as String;
        final q=StockQuantity.ticks(row['quantity']);
        if(original is String){
          final perItem=returned.putIfAbsent(original,()=> <String,int>{});
          perItem[item]=(perItem[item]??0)+q;
        }else{
          originalLines.putIfAbsent(entry['id'] as String,()=> <Map<String,dynamic>>[]).add(line);
        }
      }
      for(final item in originalLines.entries){
        final entry=byId[item.key]!;
        final lines=<Map<String,dynamic>>[];
        for(final line in item.value){
          final id=line['item_id'] as String;
          final factor=(line['unit_factor'] as int?)??1;
          final original=StockQuantity.ticks(line['quantity']);
          final used=originals.containsKey(item.key)?original:(returned[item.key]?[id]??0);
          final remaining=StockQuantity.units((original-used)~/factor);
          if(remaining>0) lines.add({'itemId':id,'itemName':line['itemName'],'unit':line['unit'],'quantity':remaining});
        }
        entry['returnableLines']=lines;
        if(lines.isEmpty) entry['returnedById']=originals[item.key]??'complete';
      }
      await LegacyOperationalRestore.merge(txn,data);
      final inventory=(data['inventory'] as List).cast<Map<String,dynamic>>();
      final items={for(final row in inventory)row['id']:row};
      for(final row in await txn.query('inventory_unit_settings')){
        final item=items[row['item_id']];
        if(item!=null) item.addAll(jsonDecode(row['settings_json'] as String) as Map<String,dynamic>);
      }
      await LocalMasterCatalog.attach(txn,data);
      await InventoryLocations.attach(txn,data);
      await LocalMasterCatalog.attachAccountMeta(txn,data);
      await LocalWorkspaceSettings.attach(txn,data);
      final workspaceMap=data['workspace'];
      if(workspaceMap is Map<String,dynamic>){
        workspaceMap['catalogDictionaries']=await LocalStockCatalog.readCatalogDictionaries(txn);
      }
      data['stockTransfers']=await StockTransferCommands.listTransfers(txn);
      await LocalInvoiceRoles.attachCashboxes(txn,data);
      await LocalDocumentLifecycle.attach(txn,data);
      data['erpData']=await LocalErpRecords.read(txn);
      return data;
  }

  /// Read-only counterpart of StatementPosting. Use the roles recorded at
  /// posting time, never today's workspace settings or a mutable item cost.
  /// Keep unlinked historical documents on the existing report fallback.
  static void _attachStatement(Map<String, dynamic> entry,
      {Map<String, dynamic>? stock}) {
    final legs = entry['journalLines'];
    if (entry['deleted'] == true || entry['exchangeRate'] != 1 ||
        !const {'posted', 'reversed'}.contains(entry['postingStatus']) ||
        legs is! List || legs.length < 2) {
      return;
    }
    final balances = <String, int>{};
    for (final line in legs) {
      final account = line['accountId'] as String;
      final debit = line['debitMinor'] as int;
      final credit = line['creditMinor'] as int;
      balances[account] = (balances[account] ?? 0) + debit - credit;
    }
    if (balances.values.fold<int>(0, (total, net) => total + net) != 0) {
      return;
    }
    final counterpart = balances[entry['counterpartAccountId']];
    final returned = entry['kind'] == 'return';
    final taxCredit = -(balances[stock?['taxAccountId']] ?? 0);
    final sale = stock == null ? entry['direction'] == 'debit' : stock['sale'] == true;
    final revenue = sale ? -(counterpart ?? 0) : 0;
    if (stock != null && (stock['accountId'] != entry['accountId'] ||
        stock['counterpartAccountId'] != entry['counterpartAccountId'] ||
        (entry['direction'] == 'debit') != (sale != returned) ||
        (sale != returned ? taxCredit : -taxCredit) != stock['taxMinor'] ||
        sale && (returned ? -revenue : revenue) != stock['netMinor'])) {
      return;
    }
    if (stock == null && (counterpart == null ||
        (sale ? -counterpart : counterpart) / 100 != entry['amount'])) {
      return;
    }

    // Cash settlement legs offset the party, not the posting counterpart.
    // Inventory receipts capitalize stock; only free purchases are expenses.
    entry['statementPosting'] = {
      'revenueMinor': revenue,
      'costMinor': sale ? (balances[stock?['costAccountId']] ?? 0) : 0,
      'purchaseExpenseMinor': !sale && stock == null ? counterpart : 0,
      'varianceMinor': balances[stock?['inventoryAdjustmentAccountId']] ?? 0,
      'taxCreditMinor': taxCredit,
    };
  }

  static Map<String, dynamic> fromSnapshot(
    LocalDbSnapshot snapshot, {
    CurrencyCode defaultCurrency = CurrencyCode.sar,
  }) {
    final currencyLabel = defaultCurrency.label;
    final companyName = snapshot.companyName?.trim().isNotEmpty == true
        ? snapshot.companyName!.trim()
        : 'نسقو برو ERP';

    return {
      'workspaceId': workspaceId,
      'userEmail': 'offline@nasqo.local',
      'workspace': {
        'id': workspaceId,
        'ownerId': workspaceId,
        'companyName': companyName,
        'defaultCurrency': currencyLabel,
        'whatsappProvider': 'nasqo',
        'whatsappInstantEnabled': false,
        'whatsappPhone': '',
      },
      'currencies': [
        {
          'id': 1,
          'code': defaultCurrency.name.toUpperCase(),
          'name': currencyLabel,
          'symbol': currencyLabel,
          'ratePrimary': 1,
          'rateSecondary': 1,
          'nameSecondary': '',
        },
      ],
      // This older local SQLite schema has no group/cashbox tables; do not
      // invent financial master records while building a compatibility view.
      'accountGroups': <Map<String, dynamic>>[],
      'cashboxes': <Map<String, dynamic>>[],
      'accounts': [
        for (var index = 0; index < snapshot.accounts.length; index++)
          _account(snapshot.accounts[index], index),
      ],
      'ledger': [
        for (final entry in snapshot.ledger) _ledger(entry),
      ],
      'warehouses': [
        for (var index = 0; index < snapshot.warehouses.length; index++)
          _warehouse(snapshot.warehouses[index], index),
      ],
      'inventory': [
        for (final item in snapshot.inventory) _item(item),
      ],
      'uiPreferences': {
        'themeMode': snapshot.isDarkMode == true ? 'dark' : 'light',
        ...snapshot.uiPreferences,
      },
      'capabilities': {
        'offlineReady': true,
        'printingSupported': true,
        'pdfExportSupported': true,
        'filePickerSupported': true,
        'googleDriveConfigured': FirebaseSyncAuth.configured,
        'whatsappShareSupported': true,
        'readOnlyFinancial': true,
        'localAccountCreation': true,
        'localDocumentPosting': true,
        'localStockPosting': true,
        'localCatalogEditing': true,
        'localCatalogPurchasePrice': true,
      },
      'activeRoute': 'dashboard',
      'activeCurrency': currencyLabel,
      'snapshotVersion': 1,
    };
  }

  static Map<String, dynamic> _account(AccountRecord a, int index) => {
        'id': a.id,
        'ownerId': workspaceId,
        'name': a.name,
        'category': a.category.name,
        'phone': a.phone,
        'creditLimit': a.creditLimit,
        'currency': a.currency.label,
        'isCashAccount': a.isCashAccount,
        'accountImage': '1',
        'sortOrder': index,
        'settlement': false,
        'documentNumberRequired': false,
        'messageMethod': 'sms',
        'sendMode': 'never',
        'note': a.note,
        'openingBalance': a.openingBalance,
        'openingDirection': a.openingDirection.name,
        'codeNumber': a.codeNumber,
      };

  static Map<String, dynamic> _ledger(LedgerEntryRecord entry) => {
        'id': entry.id,
        'ownerId': workspaceId,
        'accountId': entry.accountId,
        'accountName': entry.accountName,
        'counterpartAccountId': entry.counterpartAccountId,
        'counterpartAccountName': entry.counterpartAccountName,
        'kind': _webKind(entry.kind),
        'typeLabel': entry.typeLabel,
        'payment': entry.payment.name,
        'direction': entry.direction.name,
        'amount': entry.amount,
        'currency': entry.currency.label,
        'exchangeRate': entry.exchangeRate,
        'details': entry.details,
        'documentNumber': entry.documentNumber,
        'warehouseId': entry.warehouseId,
        'warehouseName': entry.warehouseName,
        'invoiceContent': entry.invoiceContent,
        if (entry.postingStatus != null) 'postingStatus': entry.postingStatus,
        'entryNumber': entry.entryNumber,
        'deleted': entry.deleted,
        'entryDate': entry.entryDate,
        'expenseCategory': entry.expenseCategory,
        'createdAtMs': DateTime.tryParse(entry.entryDate)
                ?.millisecondsSinceEpoch ??
            0,
      };

  static String _webKind(LedgerKind kind) => switch (kind) {
        LedgerKind.returnEntry => 'return',
        LedgerKind.simpleEntry => 'simple-entry',
        _ => kind.name,
      };

  static Map<String, dynamic> _warehouse(WarehouseRecord w, int index) => {
        'id': w.id,
        'ownerId': workspaceId,
        'name': w.name,
        'details': w.details,
        'isDefault': w.isDefault,
        'codeNumber': index + 1,
      };

  static Map<String, dynamic> _item(InventoryItemRecord item) => {
        'id': item.id,
        'ownerId': workspaceId,
        'name': item.name,
        'unit': item.unit,
        'quantity': item.quantity,
        'avgCost': item.avgCost,
        'warehouseId': item.warehouseId,
        'minThreshold': item.minThreshold,
        'sku': item.sku,
      };
}
