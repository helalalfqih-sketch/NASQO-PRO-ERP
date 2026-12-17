import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_output.dart';

void main() {
  test('V23.4 readWhatsAppShareContext computes exact previous, post-transaction, current balances and historical flag without DB mutations', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_v234_wa_ctx_');
    try {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      await databaseFactory.setDatabasesPath(dir.path);

      final local = LocalDatabase.instance;
      final db = await local.database;

      await db.insert('accounts', {
        'id': 'acc_cust_1',
        'name': 'مؤسسة الأفق التجارية',
        'category': 'clients',
        'phone': '967771234567',
        'creditLimit': 50000.0,
        'currency': 'sar',
        'isCashAccount': 0,
        'note': '',
        'openingBalance': 500.0,
        'openingDirection': 'debit', // -50000 minor (عليكم)
        'codeNumber': 10,
      });
      await db.insert('warehouses', {
        'id': 'wh_1',
        'name': 'المخزن الرئيسي',
        'details': '',
        'isDefault': 1,
      });

      // Entry 1 (2026-12-01, #1001): Sales invoice 1000.00 debit -> prev -50000, post -150000
      await db.insert('ledger_entries', {
        'id': 'inv_1',
        'accountId': 'acc_cust_1',
        'accountName': 'مؤسسة الأفق التجارية',
        'kind': 'invoice',
        'typeLabel': 'فاتورة بيع',
        'payment': 'credit',
        'direction': 'debit',
        'amount': 1000.0,
        'currency': 'sar',
        'exchangeRate': 1.0,
        'details': 'توريد بضاعة',
        'documentNumber': 'INV-1001',
        'warehouseId': 'wh_1',
        'warehouseName': 'المخزن الرئيسي',
        'expenseCategory': '',
        'entryNumber': 1001,
        'deleted': 0,
        'entryDate': '2026-12-01',
        'counterpartAccountId': '',
        'counterpartAccountName': '',
        'invoiceContent': 'free',
        'postingStatus': 'posted',
      });

      // Entry 2 (2026-12-02, #1002): Receipt voucher 2000.00 credit -> prev -150000, post +50000 (لكم)
      await db.insert('ledger_entries', {
        'id': 'vch_2',
        'accountId': 'acc_cust_1',
        'accountName': 'مؤسسة الأفق التجارية',
        'kind': 'voucher',
        'typeLabel': 'سند قبض',
        'payment': 'cash',
        'direction': 'credit',
        'amount': 2000.0,
        'currency': 'sar',
        'exchangeRate': 1.0,
        'details': 'سداد دفعة',
        'documentNumber': 'VCH-1002',
        'warehouseId': '',
        'warehouseName': '',
        'expenseCategory': '',
        'entryNumber': 1002,
        'deleted': 0,
        'entryDate': '2026-12-02',
        'counterpartAccountId': '',
        'counterpartAccountName': '',
        'invoiceContent': 'none',
        'postingStatus': 'posted',
      });

      // Entry 3 (2026-12-03, #1003): Sales return 300.00 credit -> prev +50000, post +80000 (لكم)
      await db.insert('ledger_entries', {
        'id': 'ret_3',
        'accountId': 'acc_cust_1',
        'accountName': 'مؤسسة الأفق التجارية',
        'kind': 'return',
        'typeLabel': 'مرتجع مبيعات',
        'payment': 'credit',
        'direction': 'credit',
        'amount': 300.0,
        'currency': 'sar',
        'exchangeRate': 1.0,
        'details': 'مرتجع أصناف',
        'documentNumber': 'RET-1003',
        'warehouseId': 'wh_1',
        'warehouseName': 'المخزن الرئيسي',
        'expenseCategory': '',
        'entryNumber': 1003,
        'deleted': 0,
        'entryDate': '2026-12-03',
        'counterpartAccountId': '',
        'counterpartAccountName': '',
        'invoiceContent': 'free',
        'postingStatus': 'posted',
      });

      final countBefore = ((await db.rawQuery('SELECT COUNT(*) AS n FROM ledger_entries')).single['n'] as num).toInt();

      // Historical document (inv_1): must distinguish post-transaction (-150000) vs current (+80000)
      final histCtx = await HybridLocalSnapshotAdapter.readWhatsAppShareContext(
        db,
        accountId: 'acc_cust_1',
        entryId: 'inv_1',
      );
      expect(histCtx['previousBalanceMinor'], -50000);
      expect(histCtx['transactionAmountMinor'], 100000);
      expect(histCtx['postTransactionBalanceMinor'], -150000);
      expect(histCtx['currentBalanceMinor'], 80000);
      expect(histCtx['isHistorical'], true);
      expect(histCtx['currency'], 'ريال');

      // Latest document (ret_3): not historical, post == current == +80000
      final latestCtx = await HybridLocalSnapshotAdapter.readWhatsAppShareContext(
        db,
        accountId: 'acc_cust_1',
        entryId: 'ret_3',
      );
      expect(latestCtx['previousBalanceMinor'], 50000);
      expect(latestCtx['postTransactionBalanceMinor'], 80000);
      expect(latestCtx['currentBalanceMinor'], 80000);
      expect(latestCtx['isHistorical'], false);

      // Account statement (entryId == null): 3 chronological rows with running balances
      final stmtCtx = await HybridLocalSnapshotAdapter.readWhatsAppShareContext(
        db,
        accountId: 'acc_cust_1',
      );
      expect(stmtCtx['openingBalanceMinor'], -50000);
      expect(stmtCtx['currentBalanceMinor'], 80000);
      expect(stmtCtx['isHistorical'], false);
      final rows = (stmtCtx['statementRows'] as List).cast<Map<String, dynamic>>();
      expect(rows.length, 3);
      expect(rows.map((r) => r['balanceAfterMinor']).toList(), [-150000, 50000, 80000]);

      // Protocol endpoint validates workspace and returns exact context
      final protocol = HybridReadOnlyProtocol(
        readSnapshot: () => HybridLocalSnapshotAdapter.readFromDevice(),
        readWhatsAppShareContext: (p) => HybridLocalSnapshotAdapter.readWhatsAppShareContext(
          db,
          accountId: p['accountId'] as String,
          entryId: p['entryId'] as String?,
          currency: p['currency'] as String?,
        ),
      );
      final okResp = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'wa_ctx_1',
        'action': 'getWhatsAppShareContext',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'accountId': 'acc_cust_1',
          'entryId': 'inv_1',
        },
      }))) as Map<String, dynamic>;
      expect(okResp['ok'], true);
      expect((okResp['data'] as Map)['isHistorical'], true);

      final badResp = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'wa_ctx_bad',
        'action': 'getWhatsAppShareContext',
        'payload': {
          'workspaceId': 'foreign-workspace',
          'accountId': 'acc_cust_1',
        },
      }))) as Map<String, dynamic>;
      expect(badResp['ok'], false);

      // Zero DB mutations
      final countAfter = ((await db.rawQuery('SELECT COUNT(*) AS n FROM ledger_entries')).single['n'] as num).toInt();
      expect(countAfter, countBefore);
    } finally {
      try {
        await (await LocalDatabase.instance.database).close();
      } catch (_) {}
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  });

  test('V23.4 LocalDocumentOutput whatsapp mode enforces PNG magic bytes, caption and phone validation', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_v234_doc_out_');
    try {
      String? deliveredMode;
      String? deliveredMime;
      final out = LocalDocumentOutput(
        cachePath: () async => dir.path,
        destination: (file, name, mime, mode) async {
          deliveredMode = mode;
          deliveredMime = mime;
          return true;
        },
      );

      // Valid PNG header bytes
      final pngBytes = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
      final begin = await out.handle('beginDocumentExport', {
        'workspaceId': 'local-erp-workspace',
        'fileName': 'nasqo-document-1001.png',
        'mimeType': 'image/png',
        'sizeBytes': pngBytes.length,
        'mode': 'whatsapp',
        'caption': '*نسقو برو*\nفاتورة بيع رقم #1001',
        'phone': '967771234567',
      });
      final exportId = begin['exportId'] as String;
      await out.handle('appendDocumentExport', {
        'workspaceId': 'local-erp-workspace',
        'exportId': exportId,
        'offset': 0,
        'base64': base64Encode(pngBytes),
      });
      final done = await out.handle('finishDocumentExport', {
        'workspaceId': 'local-erp-workspace',
        'exportId': exportId,
      });
      expect(done['completed'], true);
      expect(done['mode'], 'whatsapp');
      expect(deliveredMode, 'whatsapp');
      expect(deliveredMime, 'image/png');

      // Non-PNG rejected for whatsapp mode
      await expectLater(
        () => out.handle('beginDocumentExport', {
          'workspaceId': 'local-erp-workspace',
          'fileName': 'doc.pdf',
          'mimeType': 'application/pdf',
          'sizeBytes': 10,
          'mode': 'whatsapp',
        }),
        throwsArgumentError,
      );

      // Malformed phone rejected
      await expectLater(
        () => out.handle('beginDocumentExport', {
          'workspaceId': 'local-erp-workspace',
          'fileName': 'doc.png',
          'mimeType': 'image/png',
          'sizeBytes': 10,
          'mode': 'whatsapp',
          'phone': 'invalid-phone!',
        }),
        throwsArgumentError,
      );
    } finally {
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  });
}
