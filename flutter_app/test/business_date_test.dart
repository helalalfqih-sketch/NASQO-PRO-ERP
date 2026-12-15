import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/business_date.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_business_setup.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('TIME-001: Aden leap day, year rollover, device zone and workspace overrides', () {
    expect(businessTimeZone({}), 'Asia/Aden');
    for (final entry in {
      '2024-02-28T20:00:00Z': '2024-02-28',
      '2024-02-28T20:59:59.999Z': '2024-02-28',
      '2024-02-28T21:00:00Z': '2024-02-29',
      '2024-02-28T22:00:00Z': '2024-02-29',
      '2024-02-28T23:59:59.999Z': '2024-02-29',
      '2024-02-29T00:00:00Z': '2024-02-29',
      '2024-02-29T21:00:00Z': '2024-03-01',
      '2026-12-31T21:00:00Z': '2027-01-01',
    }.entries) {
      final instant = DateTime.parse(entry.key);
      expect(businessDate(instant: instant), entry.value, reason: entry.key);
      expect(businessDate(instant: instant.toLocal()), entry.value, reason: entry.key);
    }
    for (final zone in LocalBusinessSetup.zones) {
      expect(businessTimeZone({'businessProfile': {'timezone': zone}}), zone);
    }
    expect(() => businessTimeZone({'businessProfile': {}}), throwsStateError);
    expect(() => businessTimeZone({'businessProfile': {'timezone': 'Not/AZone'}}), throwsStateError);
    expect(businessDate(instant: DateTime.utc(2026, 12, 31, 22), timeZone: 'UTC'), '2026-12-31');
    // Eastern midnight occurs an hour earlier in summer.
    expect(businessDate(instant: DateTime.utc(2026, 7, 1, 4), timeZone: 'America/New_York'), '2026-07-01');
    expect(businessDate(instant: DateTime.utc(2026, 1, 1, 4), timeZone: 'America/New_York'), '2025-12-31');
  });

  test('TIME-001: journal lock uses business day, preserves UTC and writes nothing on rejection', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-time-001-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    addTearDown(() async {
      await db.close();
      await dir.delete(recursive: true);
    });
    const workspace = 'local-erp-workspace';
    await local.createAccountAtomic(workspace, 'op-cash', const AccountRecord(
      id: 'cash', name: 'Cash', category: AccountCategory.transfers, isCashAccount: true,
    ));
    await local.createAccountAtomic(workspace, 'op-revenue', const AccountRecord(
      id: 'revenue', name: 'Revenue', category: AccountCategory.sales,
    ));
    await db.insert('erp_state', {
      'stateKey': 'sync_workspace_binding', 'payloadJson': workspace,
      'updatedAt': '2026-12-31T12:00:00Z',
    });
    await LocalWorkspaceSettings(local).save(workspace, {'closedUntilDate': '2026-12-31'});
    final before = await local.pendingOperations(workspace);
    final posting = JournalPosting(local);
    Future<Map<String, dynamic>> post(String id, DateTime instant) => posting.post(
      workspaceId: workspace, operationId: id, journalId: id,
      currency: CurrencyCode.sar, createdAt: instant,
      lines: const [
        JournalLine(accountId: 'cash', debitMinor: 100),
        JournalLine(accountId: 'revenue', creditMinor: 100),
      ],
    );
    final midnight = DateTime.utc(2026, 12, 31, 21);
    await expectLater(
      post('closed', midnight.subtract(const Duration(milliseconds: 1))),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );
    expect(await db.query('journal_entries'), isEmpty);
    expect(await db.query('journal_lines'), isEmpty);
    expect(await local.pendingOperations(workspace), hasLength(before.length));
    await post('open', midnight);
    await post('open', midnight.toLocal());
    expect((await db.query('journal_entries')).single['created_at'], midnight.toIso8601String());
    expect(await db.query('journal_lines'), hasLength(2));
    expect(await local.pendingOperations(workspace), hasLength(before.length + 1));
  });
}
