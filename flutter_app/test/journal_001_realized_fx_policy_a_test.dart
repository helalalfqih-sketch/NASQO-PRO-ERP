import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/fx_settlement_commands.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  late Directory dir;
  late LocalDatabase local;

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-journal001-fx-');
    await databaseFactory.setDatabasesPath(dir.path);
    local = LocalDatabase.instance;
    await local.database;
  });

  tearDownAll(() async {
    final db = await local.database;
    await db.close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  test('JOURNAL-001 Policy A: Case A gain, Case B partial settlements, Case C returns/reversals, fiscal lock, backup round-trip and bridge parity', () async {
    const w = HybridLocalSnapshotAdapter.workspaceId;
    final db = await local.database;
    final snap0 = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final accs0 = (snap0['accounts'] as List).cast<Map<String, dynamic>>();

    // 1. Non-FX readiness pass must NOT mutate existing upgraded account snapshots with FX accounts
    expect(accs0.where((a) => a['id'] == 'nasqo-system-sar-fxGain'), isEmpty);
    expect(accs0.where((a) => a['id'] == 'nasqo-system-sar-fxLoss'), isEmpty);

    // Create customer & supplier accounts (USD foreign party accounts)
    final accCmd = LocalAccountCommands(local);
    final custId = await accCmd.save(w, 'fx-cust-a', {
      'name': 'عميل دولار أ',
      'category': 'clients',
      'currency': 'دولار',
      'isCashAccount': false,
      'openingBalance': 0,
    });
    final suppId = await accCmd.save(w, 'fx-supp-b', {
      'name': 'مورد دولار ب',
      'category': 'purchases',
      'currency': 'دولار',
      'isCashAccount': false,
      'openingBalance': 0,
    });

    final fx = FxSettlementCommands(local);
    const cashId = 'nasqo-system-sar-cash';
    const fxGainId = 'nasqo-system-sar-fxGain';
    const fxLossId = 'nasqo-system-sar-fxLoss';

    // =========================================================================
    // CASE A — REALIZED GAIN
    // Sales invoice: 100 USD x 530 YER = 53,000 YER (5,300,000 minor)
    // Full settlement: 100 USD x 540 YER = 54,000 YER (5,400,000 minor)
    // Expected: Debit cash 54,000 | Credit customer 53,000 | Credit FX Gain 1,000
    // =========================================================================
    final caseAInv = await fx.postForeignObligation(w, 'op-caseA-inv', {
      'id': 'caseA-inv',
      'accountId': custId,
      'direction': 'debit',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 530.0,
      'entryDate': '2026-02-01',
      'entryNumber': 9001,
      'documentNumber': 'FX-INV-A',
    });
    expect(caseAInv['obligation']['originalCarryingMinor'], 5300000);
    expect(caseAInv['obligation']['remainingForeignMinor'], 10000);
    expect(caseAInv['fxGainAccountId'], fxGainId);
    expect(caseAInv['fxLossAccountId'], fxLossId);
    final fxAccRows = await db.query('accounts', where: 'id IN (?, ?)', whereArgs: [fxGainId, fxLossId]);
    expect(fxAccRows.length, 2);
    expect(fxAccRows.singleWhere((r) => r['id'] == fxGainId)['name'], contains('أرباح فروق العملة المحققة'));
    expect(fxAccRows.singleWhere((r) => r['id'] == fxLossId)['name'], contains('خسائر فروق العملة المحققة'));

    // Idempotent retry must NOT duplicate journal or alter entryNumber
    final caseAInvRetry = await fx.postForeignObligation(w, 'op-caseA-inv', {
      'id': 'caseA-inv',
      'accountId': custId,
      'direction': 'debit',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 530.0,
      'entryDate': '2026-02-01',
      'entryNumber': 9001,
      'documentNumber': 'FX-INV-A',
    });
    expect(caseAInvRetry['id'], 'caseA-inv');

    final caseASettle = await fx.settleForeignObligation(w, 'op-caseA-settle', {
      'id': 'caseA-settle',
      'obligationId': 'caseA-inv',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 540.0,
      'cashAccountId': cashId,
      'entryDate': '2026-02-05',
      'entryNumber': 9002,
      'documentNumber': 'FX-REC-A',
    });
    expect(caseASettle['settlement']['settledFunctionalMinor'], 5400000);
    expect(caseASettle['settlement']['carryingRelievedMinor'], 5300000);
    expect(caseASettle['settlement']['fxGainMinor'], 100000);
    expect(caseASettle['settlement']['fxLossMinor'], 0);
    expect(caseASettle['obligation']['remainingForeignMinor'], 0);
    expect(caseASettle['obligation']['remainingCarryingMinor'], 0);

    final caseALines = await db.query('journal_lines',
        where: 'journal_id = ?', whereArgs: ['caseA-settle'], orderBy: 'rowid ASC');
    expect(caseALines.map((r) => [r['account_id'], r['debit_minor'], r['credit_minor']]).toList(), [
      [cashId, 5400000, 0],
      [custId, 0, 5300000],
      [fxGainId, 0, 100000],
    ]);

    // Over-settlement on fully settled Case A must fail atomically
    await expectLater(
      fx.settleForeignObligation(w, 'op-caseA-over', {
        'id': 'caseA-over',
        'obligationId': 'caseA-inv',
        'currency': 'دولار',
        'amount': 1.0,
        'exchangeRate': 540.0,
        'cashAccountId': cashId,
        'entryDate': '2026-02-06',
      }),
      throwsStateError,
    );

    // =========================================================================
    // CASE B — PARTIAL SUPPLIER SETTLEMENTS
    // Purchase invoice: 100 USD x 530 YER = 53,000 YER
    // Settle 1: 60 USD x 540 = 32,400 -> Dr Supplier 31,800 | Dr FX Loss 600 | Cr Cash 32,400
    // Settle 2: 40 USD x 525 = 21,000 -> Dr Supplier 21,200 | Cr Cash 21,000 | Cr FX Gain 200
    // Remaining payable: 0
    // =========================================================================
    await fx.postForeignObligation(w, 'op-caseB-inv', {
      'id': 'caseB-inv',
      'accountId': suppId,
      'direction': 'credit',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 530.0,
      'entryDate': '2026-02-01',
      'entryNumber': 9003,
      'documentNumber': 'FX-PUR-B',
    });

    final caseB1 = await fx.settleForeignObligation(w, 'op-caseB-s1', {
      'id': 'caseB-s1',
      'obligationId': 'caseB-inv',
      'currency': 'دولار',
      'amount': 60.0,
      'exchangeRate': 540.0,
      'cashAccountId': cashId,
      'entryDate': '2026-02-03',
      'entryNumber': 9004,
      'documentNumber': 'FX-PAY-B1',
    });
    expect(caseB1['settlement']['carryingRelievedMinor'], 3180000);
    expect(caseB1['settlement']['fxLossMinor'], 60000);
    expect(caseB1['settlement']['fxGainMinor'], 0);
    expect(caseB1['obligation']['remainingForeignMinor'], 4000);
    expect(caseB1['obligation']['remainingCarryingMinor'], 2120000);

    final caseB1Lines = await db.query('journal_lines',
        where: 'journal_id = ?', whereArgs: ['caseB-s1'], orderBy: 'rowid ASC');
    expect(caseB1Lines.map((r) => [r['account_id'], r['debit_minor'], r['credit_minor']]).toList(), [
      [suppId, 3180000, 0],
      [fxLossId, 60000, 0],
      [cashId, 0, 3240000],
    ]);

    // Cross-currency substitution attempt (settling USD obligation with EUR) MUST be rejected
    await expectLater(
      fx.settleForeignObligation(w, 'op-caseB-badcur', {
        'id': 'caseB-badcur',
        'obligationId': 'caseB-inv',
        'currency': 'يورو',
        'amount': 40.0,
        'exchangeRate': 525.0,
        'cashAccountId': cashId,
        'entryDate': '2026-02-04',
      }),
      throwsStateError,
    );

    final caseB2 = await fx.settleForeignObligation(w, 'op-caseB-s2', {
      'id': 'caseB-s2',
      'obligationId': 'caseB-inv',
      'currency': 'دولار',
      'amount': 40.0,
      'exchangeRate': 525.0,
      'cashAccountId': cashId,
      'entryDate': '2026-02-07',
      'entryNumber': 9005,
      'documentNumber': 'FX-PAY-B2',
    });
    expect(caseB2['settlement']['carryingRelievedMinor'], 2120000);
    expect(caseB2['settlement']['settledFunctionalMinor'], 2100000);
    expect(caseB2['settlement']['fxGainMinor'], 20000);
    expect(caseB2['settlement']['fxLossMinor'], 0);
    expect(caseB2['obligation']['remainingForeignMinor'], 0);
    expect(caseB2['obligation']['remainingCarryingMinor'], 0);

    final caseB2Lines = await db.query('journal_lines',
        where: 'journal_id = ?', whereArgs: ['caseB-s2'], orderBy: 'rowid ASC');
    expect(caseB2Lines.map((r) => [r['account_id'], r['debit_minor'], r['credit_minor']]).toList(), [
      [suppId, 2120000, 0],
      [cashId, 0, 2100000],
      [fxGainId, 0, 20000],
    ]);

    // =========================================================================
    // CASE C — RETURNS & REVERSALS (HISTORICAL RATE, ZERO ARTIFICIAL FX)
    // =========================================================================
    await fx.postForeignObligation(w, 'op-caseC-inv', {
      'id': 'caseC-inv',
      'accountId': custId,
      'direction': 'debit',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 530.0,
      'entryDate': '2026-02-08',
      'entryNumber': 9006,
    });

    // Attempting return at a different (current) rate 540 must be rejected!
    await expectLater(
      fx.returnForeignObligation(w, 'op-caseC-badrate', {
        'id': 'caseC-badrate',
        'obligationId': 'caseC-inv',
        'amount': 100.0,
        'exchangeRate': 540.0,
        'entryDate': '2026-02-09',
      }),
      throwsArgumentError,
    );

    final caseCReturn = await fx.returnForeignObligation(w, 'op-caseC-ret', {
      'id': 'caseC-ret',
      'obligationId': 'caseC-inv',
      'amount': 100.0,
      'entryDate': '2026-02-09',
      'entryNumber': 9007,
    });
    expect(caseCReturn['historicalRate'], 530.0);
    expect(caseCReturn['carryingReversedMinor'], 5300000);
    expect(caseCReturn['fxGainMinor'], 0);
    expect(caseCReturn['fxLossMinor'], 0);
    expect(caseCReturn['obligation']['remainingForeignMinor'], 0);
    expect(caseCReturn['obligation']['remainingCarryingMinor'], 0);

    // Reverse Case A settlement: must reverse cash, AR, AND exact FX gain leg and restore Case A remaining!
    final revA = await fx.reverseFxSettlement(w, 'op-rev-caseA', {
      'id': 'rev-caseA-settle',
      'settlementId': 'caseA-settle',
      'entryDate': '2026-02-10',
      'entryNumber': 9008,
    });
    expect(revA['obligation']['remainingForeignMinor'], 10000);
    expect(revA['obligation']['remainingCarryingMinor'], 5300000);
    final revALines = await db.query('journal_lines',
        where: 'journal_id = ?', whereArgs: ['rev-caseA-settle'], orderBy: 'rowid ASC');
    expect(revALines.map((r) => [r['account_id'], r['debit_minor'], r['credit_minor']]).toList(), [
      [cashId, 0, 5400000],
      [custId, 5300000, 0],
      [fxGainId, 100000, 0],
    ]);

    // Double reversal must be rejected atomically!
    await expectLater(
      fx.reverseFxSettlement(w, 'op-rev-caseA-dup', {
        'id': 'rev-caseA-dup',
        'settlementId': 'caseA-settle',
        'entryDate': '2026-02-10',
      }),
      throwsStateError,
    );

    // Re-settle Case A cleanly at 540 after reversal -> back to 0 remaining, exact 1,000 gain once!
    await fx.settleForeignObligation(w, 'op-caseA-resettle', {
      'id': 'caseA-resettle',
      'obligationId': 'caseA-inv',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 540.0,
      'cashAccountId': cashId,
      'entryDate': '2026-02-11',
      'entryNumber': 9009,
    });

    // =========================================================================
    // UNEVEN FRACTIONAL 3-PART SETTLEMENT — ZERO ROUNDING DUST
    // =========================================================================
    await fx.postForeignObligation(w, 'op-round-inv', {
      'id': 'round-inv',
      'accountId': custId,
      'direction': 'debit',
      'currency': 'دولار',
      'amount': 100.0,
      'exchangeRate': 533.33,
      'entryDate': '2026-02-12',
      'entryNumber': 9010,
    });
    final r1 = await fx.settleForeignObligation(w, 'op-round-s1', {
      'id': 'round-s1', 'obligationId': 'round-inv', 'currency': 'دولار',
      'amount': 33.33, 'exchangeRate': 535.0, 'cashAccountId': cashId, 'entryDate': '2026-02-13', 'entryNumber': 9011,
    });
    final r2 = await fx.settleForeignObligation(w, 'op-round-s2', {
      'id': 'round-s2', 'obligationId': 'round-inv', 'currency': 'دولار',
      'amount': 33.33, 'exchangeRate': 531.0, 'cashAccountId': cashId, 'entryDate': '2026-02-14', 'entryNumber': 9012,
    });
    final r3 = await fx.settleForeignObligation(w, 'op-round-s3', {
      'id': 'round-s3', 'obligationId': 'round-inv', 'currency': 'دولار',
      'amount': 33.34, 'exchangeRate': 534.0, 'cashAccountId': cashId, 'entryDate': '2026-02-15', 'entryNumber': 9013,
    });
    final totalCarryingRelieved = (r1['settlement']['carryingRelievedMinor'] as int) +
        (r2['settlement']['carryingRelievedMinor'] as int) +
        (r3['settlement']['carryingRelievedMinor'] as int);
    expect(totalCarryingRelieved, 5333300);
    expect(r3['obligation']['remainingForeignMinor'], 0);
    expect(r3['obligation']['remainingCarryingMinor'], 0);

    // =========================================================================
    // CLOSED FISCAL PERIOD PROTECTION
    // =========================================================================
    await LocalWorkspaceSettings(local).save(w, {'closedUntilDate': '2026-01-31'});
    await expectLater(
      fx.postForeignObligation(w, 'op-closed-period', {
        'id': 'closed-inv',
        'accountId': custId,
        'direction': 'debit',
        'currency': 'دولار',
        'amount': 10.0,
        'exchangeRate': 530.0,
        'entryDate': '2026-01-31',
      }),
      throwsStateError,
    );

    // =========================================================================
    // GLOBAL JOURNAL & TRIAL BALANCE INVARIANTS + SQLITE PRAGMAS
    // =========================================================================
    final perJournal = await db.rawQuery('''
      SELECT journal_id, SUM(debit_minor) AS d, SUM(credit_minor) AS c, COUNT(*) AS legs
      FROM journal_lines
      GROUP BY journal_id
    ''');
    expect(perJournal.length, 13);
    for (final row in perJournal) {
      expect(row['d'], equals(row['c']), reason: 'Unbalanced journal ${row['journal_id']}');
      expect((row['d'] as int), greaterThan(0));
      expect((row['legs'] as int), greaterThanOrEqualTo(2));
    }

    final snapshot = await local.loadSnapshot();
    final tb = AccountingEngine.computeTrialBalance(
      snapshot.accounts,
      snapshot.ledger,
      journalLines: snapshot.journalLines,
      currency: CurrencyCode.sar,
    );
    expect(tb.totalDebitTurnoverExact.toExactString(), tb.totalCreditTurnoverExact.toExactString());
    // Customer and Supplier net closing balances MUST be exact 0.00!
    final custRow = tb.rows.singleWhere((r) => r.accountId == custId);
    final suppRow = tb.rows.singleWhere((r) => r.accountId == suppId);
    expect(custRow.closingDebitExact.toExactString(), '0');
    expect(custRow.closingCreditExact.toExactString(), '0');
    expect(suppRow.closingDebitExact.toExactString(), '0');
    expect(suppRow.closingCreditExact.toExactString(), '0');

    // =========================================================================
    // BACKUP / RESTORE ROUND-TRIP & BRIDGE PROTOCOL VERIFICATION
    // =========================================================================
    final backup = LocalBackupRestore(local);
    final bytes = await backup.exportNative();
    final tmpFile = await File('${dir.path}/fx-roundtrip.back').writeAsBytes(bytes);
    final inspected = await backup.inspect(tmpFile, 'fx-roundtrip.back');
    final safetySha = sha256.convert(bytes).toString();
    await backup.restoreNative(inspected, replacementSha: safetySha, prepareForUse: true);

    final stateAfterRestore = await FxSettlementCommands.readState(
      await local.database,
      obligationId: 'caseB-inv',
      settlementId: 'caseB-s2',
    );
    expect(stateAfterRestore['obligation']['remainingForeignMinor'], 0);
    expect(stateAfterRestore['settlement']['fxGainMinor'], 20000);
    expect((stateAfterRestore['journalLines'] as List).length, 3);

    // Bridge protocol check
    final proto = HybridReadOnlyProtocol(
      readSnapshot: () async => HybridLocalSnapshotAdapter.readFromDevice(),
      manageFxSettlement: (action, key, p) async {
        if (action == 'getFxSettlementState') {
          return FxSettlementCommands.readState(
            await local.database,
            obligationId: p['obligationId'] as String?,
            settlementId: p['settlementId'] as String?,
          );
        }
        throw ArgumentError('Unsupported');
      },
    );
    final resp = jsonDecode(await proto.handle(jsonEncode({
      'protocolVersion': '1.0.0',
      'kind': 'request',
      'requestId': 'fx-bridge-1',
      'action': 'getFxSettlementState',
      'payload': {'workspaceId': w, 'obligationId': 'caseA-inv', 'settlementId': 'caseA-resettle'},
    }))) as Map<String, dynamic>;
    expect(resp['ok'], true);
    expect(resp['data']['settlement']['fxGainMinor'], 100000);

    // SQLite integrity & FK verification
    final integrity = await (await local.database).rawQuery('PRAGMA integrity_check');
    expect(integrity.single.values.first, 'ok');
    final fkCheck = await (await local.database).rawQuery('PRAGMA foreign_key_check');
    expect(fkCheck, isEmpty);
  });
}
