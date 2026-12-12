import 'package:sqflite/sqflite.dart';

/// One ledger series per local workspace database. The existing erp_state PK
/// reserves numbers transactionally without changing the backup table list.
/// Legacy restores install the original ledger before erp_state, preserving
/// legitimate historical duplicate numbers. No migration rewrites a record.
class DocumentNumbering {
  static const _prefix = 'issued-ledger:';
  static const _limit = 2147483647;

  static Future<void> prepare(DatabaseExecutor db) async {
    await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_local_ledger_number ON ledger_entries(entryNumber)');
    for (final action in ['INSERT', 'UPDATE']) {
      final update = action == 'UPDATE';
      await db.execute('''
        CREATE TRIGGER IF NOT EXISTS guard_local_number_$action
        BEFORE ${update ? 'UPDATE OF entryNumber' : 'INSERT'} ON ledger_entries
        WHEN ${update ? 'OLD.entryNumber <> NEW.entryNumber AND' : ''}
          EXISTS (SELECT 1 FROM erp_state WHERE stateKey GLOB '${_prefix}*')
          AND EXISTS (SELECT 1 FROM ledger_entries WHERE entryNumber = NEW.entryNumber)
        BEGIN SELECT RAISE(ABORT, 'Duplicate document number'); END
      ''');
    }
  }

  static int? requested(Map<String, dynamic> input) {
    if (!input.containsKey('entryNumber')) return null;
    final n = input['entryNumber'];
    if (n is! int || n < 1 || n > _limit) {
      throw ArgumentError('Invalid document number');
    }
    return n;
  }

  static String _key(int n) => '$_prefix${n.toString().padLeft(10, '0')}';

  static Map<String, Object> _reservation(int n) => {
    'stateKey': _key(n),
    'payloadJson': n.toString(),
    'updatedAt': DateTime.now().toUtc().toIso8601String(),
  };

  /// A pre-upgrade draft may be the only evidence of its original number.
  static Future<void> retain(Transaction txn, int n) async {
    if (n < 1 || n > _limit) return;
    await txn.insert('erp_state', _reservation(n),
        conflictAlgorithm: ConflictAlgorithm.ignore);
  }

  /// Import only after all original ledger rows, including historical duplicates.
  static void restoreIssued(Batch batch, List<int> numbers) {
    for (final number in numbers) {
      if (number < 1 || number > _limit) throw const FormatException('Invalid document number');
      batch.insert('erp_state', _reservation(number), conflictAlgorithm: ConflictAlgorithm.abort);
    }
  }

  /// Called only in the same write transaction and after retry detection.
  static Future<int> allocate(Transaction txn, int? requested,
      {int floor = 1000}) async {
    var n = requested;
    if (n == null) {
      // Fixed-width numeric suffix keeps ORDER BY on the primary-key index.
      final row = (await txn.rawQuery('''
        SELECT MAX(?, COALESCE((SELECT MAX(entryNumber) FROM ledger_entries), 0),
          COALESCE((SELECT CAST(substr(stateKey, ?) AS INTEGER) FROM erp_state
            WHERE stateKey GLOB '${_prefix}*' ORDER BY stateKey DESC LIMIT 1), 0)) AS high
      ''', [floor, _prefix.length + 1])).single;
      n = (row['high'] as int) + 1;
    }
    if (n < 1 || n > _limit) throw ArgumentError('Invalid document number');
    final key = _key(n);
    if ((await txn.rawQuery('''
      SELECT 1 WHERE EXISTS (SELECT 1 FROM ledger_entries WHERE entryNumber = ?)
      OR EXISTS (SELECT 1 FROM erp_state WHERE stateKey = ?)
    ''', [n, key])).isNotEmpty) {
      throw StateError('Document number already exists');
    }
    await txn.insert('erp_state', _reservation(n));
    return n;
  }
}
