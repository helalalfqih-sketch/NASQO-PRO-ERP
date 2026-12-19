import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/native_haptics.dart';
import 'package:nasqo_pro_erp/services/operation_lifecycle.dart';

void main() {
  test('V19.0 NativeHaptics enforces semantic categories, disable preference, and cooldown throttling', () async {
    var clockMs = 1000;
    final fired = <HapticSemantic>[];
    final haptics = NativeHaptics(
      minIntervalMs: 60,
      nowMs: () => clockMs,
      invoker: (s) async => fired.add(s),
    );

    // Semantic categories map accurately
    expect(await haptics.triggerByName('selection'), true);
    expect(await haptics.triggerByName('confirmation'), true);
    expect(await haptics.triggerByName('warning'), true);
    expect(await haptics.triggerByName('failure'), true);
    expect(fired, [
      HapticSemantic.selection,
      HapticSemantic.confirmation,
      HapticSemantic.warning,
      HapticSemantic.failure,
    ]);

    // Rapid duplicate within 60ms cooldown is suppressed
    clockMs += 20;
    expect(await haptics.trigger(HapticSemantic.selection), false);
    expect(fired.length, 4);

    // After cooldown expires, trigger fires again
    clockMs += 50;
    expect(await haptics.trigger(HapticSemantic.selection), true);
    expect(fired.length, 5);

    // Disabling haptics suppresses all triggers
    haptics.setEnabled(false);
    clockMs += 200;
    expect(await haptics.trigger(HapticSemantic.confirmation), false);
    expect(await haptics.triggerByName('warning'), false);
    expect(fired.length, 5);

    // Unknown category is rejected safely
    haptics.setEnabled(true);
    expect(await haptics.triggerByName('unknown-pattern'), false);
  });

  test('V19.0 OperationLifecycle enforces IDLE->VALIDATING->RUNNING->SUCCESS/FAILURE/CANCELLED, duplicate lock & irreversible commit guard', () {
    final op = OperationLifecycleController();
    expect(op.state.status, OperationStatus.idle);

    // Begin validation and block duplicate submission while in-flight
    expect(op.beginValidation('save-invoice-1'), true);
    expect(op.state.status, OperationStatus.validating);
    expect(op.beginValidation('save-invoice-1'), false);

    // Progress is only set when measurable and clamped to [0, 1]
    op.markRunning('save-invoice-1', message: 'جارٍ الحفظ...', progress: 0.4);
    expect(op.state.status, OperationStatus.running);
    expect(op.state.progress, 0.4);

    // Once committed, cancellation MUST fail (never imply irreversible commit was undone)
    op.markCommitted('save-invoice-1');
    expect(op.cancel('save-invoice-1'), false);
    expect(op.state.status, OperationStatus.running);

    op.completeSuccess('save-invoice-1', message: 'تم الحفظ');
    expect(op.state.status, OperationStatus.success);
    expect(op.isBusy('save-invoice-1'), false);

    // Pre-commit cancellation is allowed
    expect(op.beginValidation('export-pdf-2'), true);
    op.markRunning('export-pdf-2');
    expect(op.cancel('export-pdf-2'), true);
    expect(op.state.status, OperationStatus.cancelled);

    // Failure path releases lock for retry
    expect(op.beginValidation('sync-3'), true);
    op.completeFailure('sync-3', message: 'تعذر الاتصال');
    expect(op.state.status, OperationStatus.failure);
    expect(op.beginValidation('sync-3'), true);
  });

  test('V18.4 + V19.0 HybridReadOnlyProtocol validates triggerHaptic and keyset cursor getLedgerPage', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo_v184_v190_');
    try {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      await databaseFactory.setDatabasesPath(dir.path);

      final local = LocalDatabase.instance;
      final db = await local.database;
      await db.insert('accounts', {
        'id': 'acc_1',
        'name': 'حساب اختبار',
        'category': 'clients',
        'phone': '',
        'creditLimit': 0.0,
        'currency': 'sar',
        'isCashAccount': 0,
        'note': '',
        'openingBalance': 0.0,
        'openingDirection': 'debit',
        'codeNumber': 1,
      });
      await db.insert('warehouses', {
        'id': 'wh_1',
        'name': 'رئيسي',
        'details': '',
        'isDefault': 1,
      });
      for (var i = 1; i <= 12; i++) {
        await db.insert('ledger_entries', {
          'id': 'l_$i',
          'accountId': 'acc_1',
          'accountName': 'حساب اختبار',
          'kind': 'voucher',
          'typeLabel': 'سند',
          'payment': 'cash',
          'direction': 'debit',
          'amount': i * 10.0,
          'currency': 'sar',
          'exchangeRate': 1.0,
          'details': 'عملية $i',
          'documentNumber': 'D-$i',
          'warehouseId': 'wh_1',
          'warehouseName': 'رئيسي',
          'expenseCategory': '',
          'entryNumber': i,
          'deleted': 0,
          'entryDate': '2026-12-17',
          'counterpartAccountId': '',
          'counterpartAccountName': '',
          'invoiceContent': 'none',
          'postingStatus': 'posted',
        });
      }

      final hapticLog = <String>[];
      final protocol = HybridReadOnlyProtocol(
        readSnapshot: () => HybridLocalSnapshotAdapter.readFromDevice(),
        triggerHaptic: (cat) async {
          hapticLog.add(cat);
          return true;
        },
        readLedgerPage: (p) => HybridLocalSnapshotAdapter.readLedgerPage(
          db,
          limit: (p['limit'] as int?) ?? 5,
          offset: (p['offset'] as int?) ?? 0,
          cursorEntryNumber: p['cursorEntryNumber'] as int?,
        ),
      );

      // Valid triggerHaptic
      final hOk = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'h1',
        'action': 'triggerHaptic',
        'payload': {'category': 'confirmation'},
      }))) as Map<String, dynamic>;
      expect(hOk['ok'], true);
      expect(hapticLog, ['confirmation']);

      // Invalid triggerHaptic rejected
      final hBad = jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'h2',
        'action': 'triggerHaptic',
        'payload': {'category': 'DROP TABLE'},
      }))) as Map<String, dynamic>;
      expect(hBad['ok'], false);

      // V22.0 one-way fire-and-forget haptic event returns '' (zero bridge reply)
      final hEventReply = await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'event',
        'action': 'triggerHaptic',
        'payload': {'category': 'selection'},
      }));
      expect(hEventReply, '');
      expect(hapticLog, ['confirmation', 'selection']);

      // Invalid one-way haptic event is silently dropped with '' (zero bridge reply)
      final hEventBad = await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'event',
        'action': 'triggerHaptic',
        'payload': {'category': 'DROP TABLE'},
      }));
      expect(hEventBad, '');
      expect(hapticLog, ['confirmation', 'selection']);

      // Deterministic keyset cursor pagination: page 1 -> page 2 -> page 3
      final p1 = (jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'p1',
        'action': 'getLedgerPage',
        'payload': {'workspaceId': 'local-erp-workspace', 'limit': 5},
      }))) as Map<String, dynamic>)['data'] as Map<String, dynamic>;
      expect((p1['items'] as List).map((e) => e['entryNumber']).toList(), [12, 11, 10, 9, 8]);
      expect(p1['hasMore'], true);
      expect(p1['nextCursorEntryNumber'], 8);

      final p2 = (jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'p2',
        'action': 'getLedgerPage',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'limit': 5,
          'cursorEntryNumber': p1['nextCursorEntryNumber'],
        },
      }))) as Map<String, dynamic>)['data'] as Map<String, dynamic>;
      expect((p2['items'] as List).map((e) => e['entryNumber']).toList(), [7, 6, 5, 4, 3]);
      expect(p2['hasMore'], true);

      final p3 = (jsonDecode(await protocol.handle(jsonEncode({
        'protocolVersion': '1.0.0',
        'kind': 'request',
        'requestId': 'p3',
        'action': 'getLedgerPage',
        'payload': {
          'workspaceId': 'local-erp-workspace',
          'limit': 5,
          'cursorEntryNumber': p2['nextCursorEntryNumber'],
        },
      }))) as Map<String, dynamic>)['data'] as Map<String, dynamic>;
      expect((p3['items'] as List).map((e) => e['entryNumber']).toList(), [2, 1]);
      expect(p3['hasMore'], false);

      // V22.1 O(1) readSingleLedgerEntry matches readFromDevice() entry without full snapshot
      final fullSnap = await HybridLocalSnapshotAdapter.readFromDevice();
      final fullEntry = (fullSnap['ledger'] as List)
          .cast<Map<String, dynamic>>()
          .firstWhere((e) => e['id'] == 'l_7');
      final singleSw = Stopwatch()..start();
      final singleEntry = await HybridLocalSnapshotAdapter.readSingleLedgerEntry(db, 'l_7');
      singleSw.stop();
      expect(singleEntry, isNotNull);
      expect(singleEntry!['id'], fullEntry['id']);
      expect(singleEntry['amount'], fullEntry['amount']);
      expect(singleEntry['entryNumber'], fullEntry['entryNumber']);
      expect(singleEntry['currency'], fullEntry['currency']);
      expect(singleEntry['accountId'], fullEntry['accountId']);
      expect(singleEntry['postingStatus'], fullEntry['postingStatus']);
      expect(await HybridLocalSnapshotAdapter.readSingleLedgerEntry(db, 'missing_id'), isNull);

      // Measure 50 fire-and-forget haptic bridge invocations (zero response JSON)
      final hapticSw = Stopwatch()..start();
      for (var i = 0; i < 50; i++) {
        final reply = await protocol.handle(jsonEncode({
          'protocolVersion': '1.0.0',
          'kind': 'event',
          'action': 'triggerHaptic',
          'payload': {'category': 'selection'},
        }));
        expect(reply, '');
      }
      hapticSw.stop();
      expect(hapticSw.elapsedMilliseconds, lessThan(250));
    } finally {
      try {
        await (await LocalDatabase.instance.database).close();
      } catch (_) {}
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  });
}
