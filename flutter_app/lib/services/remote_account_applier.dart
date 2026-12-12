import 'package:sqflite/sqflite.dart';
import '../models/erp_models.dart';

const accountSyncOperations = {'account.create', 'account.update'};
final syncIdentity = RegExp(r'^[A-Za-z0-9:_-]{1,180}$');

Map<String,dynamic> validateRemoteAccount(Object? payload) {
  if (payload is! Map<String,dynamic>) throw const FormatException('Invalid account payload');
  const strings = ['id','name','category','phone','currency','note','openingDirection'];
  const numbers = ['creditLimit','openingBalance'];
  const integers = ['isCashAccount','codeNumber'];
  if (payload.length != strings.length + numbers.length + integers.length) {
    throw const FormatException('Unexpected account fields');
  }
  final row = <String,dynamic>{};
  for (final key in strings) {
    final value = payload[key];
    if (value is! String) throw FormatException('Invalid account field: $key');
    row[key] = value;
  }
  for (final key in numbers) {
    final value = payload[key];
    if (value is! num || !value.isFinite) throw FormatException('Invalid account field: $key');
    row[key] = value;
  }
  for (final key in integers) {
    final value = payload[key];
    if (value is! int) throw FormatException('Invalid account field: $key');
    row[key] = value;
  }
  if (!syncIdentity.hasMatch(row['id'] as String) || (row['name'] as String).trim().isEmpty ||
      (row['name'] as String).length > 100 || (row['phone'] as String).length > 32 ||
      (row['note'] as String).length > 300 || (row['creditLimit'] as num) > 1000000000000 ||
      (row['codeNumber'] as int) > 9007199254740991 ||
      !AccountCategory.values.any((v) => v.name == row['category']) ||
      !CurrencyCode.values.any((v) => v.name == row['currency']) ||
      !['credit','debit'].contains(row['openingDirection']) ||
      (row['creditLimit'] as num) < 0 || ![0,1].contains(row['isCashAccount']) ||
      (row['codeNumber'] as int) < 1) {
    throw const FormatException('Invalid account record');
  }
  return row;
}
bool _same(Map<String,dynamic> a, Map<String,dynamic> b) =>
  a.length == b.length && a.keys.every((key) => a[key] == b[key]);

// Reject additional payload keys in both directions. The outbox can also hold
// unsupported financial commands that must never cross this boundary.
void validateAccountSyncCommand(Object? type, Object? payload) {
  if (type == 'account.create') {
    if (validateRemoteAccount(payload)['openingBalance'] != 0) {
      throw const FormatException('Invalid opening balance');
    }
    return;
  }
  if (type != 'account.update' || payload is! Map<String, dynamic> || payload.length != 3) {
    throw StateError('Unsupported remote operation');
  }
  final before = validateRemoteAccount(payload['before']);
  final after = validateRemoteAccount(payload['after']);
  if (payload['id'] != before['id'] || after['id'] != before['id'] ||
      before.keys.any((k) => !['name','phone','note','creditLimit'].contains(k) && before[k] != after[k])) {
    throw const FormatException('Immutable account fields changed');
  }
}

Future<void> applyRemoteAccount(Transaction txn, String workspaceId,
    Map<String, dynamic> operation) async {
  if (operation['workspace_id'] != workspaceId) throw StateError('Workspace mismatch');
  final type = operation['operation_type'];
  validateAccountSyncCommand(type, operation['payload']);
  final payload = operation['payload'] as Map<String, dynamic>;
  if (type == 'account.create') {
    await txn.insert('accounts',payload,conflictAlgorithm:ConflictAlgorithm.abort);
    return;
  }
  final before = payload['before'] as Map<String, dynamic>;
  final after = payload['after'] as Map<String, dynamic>;
  final current = await txn.query('accounts',where:'id = ?',whereArgs:[before['id']]);
  if (current.length != 1 || !_same(Map<String,dynamic>.from(current.single),before)) {
    throw StateError('Concurrent account edit: manual reconciliation required');
  }
  await txn.update('accounts',after,where:'id = ?',whereArgs:[before['id']]);
}
