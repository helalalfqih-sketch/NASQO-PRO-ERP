import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/bounded_snapshot_spool.dart';

Map<String, dynamic> syntheticFixture({int repeated = 1}) => {
  'workspaceId': 'local-erp-workspace',
  'workspace': {'companyName': 'شركة Alpha & النسقو', 'defaultCurrency': 'ريال'},
  'currencies': [{'code':'YER','rate':1}, {'code':'USD','rate':0.000125}],
  'accountGroups': <dynamic>[],
  'accounts': [{'id':'a', 'balance': 1200.55, 'details':'مختلط\n"quoted"\\'}],
  'cashboxes': <dynamic>[],
  'ledger': [
    for (var i=0; i<repeated; i++)
      {'id':'journal-$i', 'amount':12345.6789, 'debitMinor':123456789,
       'creditMinor':123456789, 'documentNumber':'INV-$i/٢٠٢٦',
       'details': 'سند — نص UTF8 😀 \\ " \n\t' + List.filled(40, 'شَا').join()}
  ],
  'warehouses': <dynamic>[],
  'inventory': [{'id':'stock','cost':0.000125,'quantity':123.4567}],
  'snapshotVersion':11,
};

void main() {
  late Directory dir;
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-spool-test-');
  });
  tearDown(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });

  test('concurrent startup staging cannot delete another active private snapshot file', () async {
    final a = syntheticFixture(repeated: 3000);
    final b = syntheticFixture(repeated: 3001);
    final pair = await Future.wait([
      BoundedSnapshotSpool.create(a, privateDirectory: dir),
      BoundedSnapshotSpool.create(b, privateDirectory: dir),
    ]);
    try {
      expect(pair[0].file.path, isNot(pair[1].file.path));
      expect(await pair[0].file.exists(), true);
      expect(await pair[1].file.exists(), true);
      expect(pair[0].totalBytes, utf8.encode(jsonEncode(a)).length);
      expect(pair[1].totalBytes, utf8.encode(jsonEncode(b)).length);
      expect(pair[0].sha256Digest, sha256.convert(utf8.encode(jsonEncode(a))).toString());
      expect(pair[1].sha256Digest, sha256.convert(utf8.encode(jsonEncode(b))).toString());
    } finally {
      await pair[0].dispose();
      await pair[1].dispose();
    }
    expect(await dir.list().toList(), isEmpty);
  });

  test('all JSON bytes and the complete SHA-256 match the unchanged original serializer', () async {
    final source = syntheticFixture(repeated: 300);
    final original = utf8.encode(jsonEncode(source));
    final spool = await BoundedSnapshotSpool.create(source, privateDirectory: dir);
    try {
      final actual = await spool.file.readAsBytes();
      expect(actual, orderedEquals(original));
      expect(spool.totalBytes, original.length);
      expect(spool.sha256Digest, sha256.convert(original).toString());
      expect(spool.peakWriterBytes, lessThanOrEqualTo(BoundedSnapshotSpool.maxWriterBytes));
    } finally {
      await spool.dispose();
    }
  });

  test('large UTF-8 string is encoded without truncation or split-surrogate corruption', () async {
    final source = syntheticFixture();
    source['ledger'] = [
      {'id':'first', 'amount':1.01,
       'details': ('ab\\\\\\"\\nع😀\\u2028' * 50000) + 'END'},
      {'id':'second','amount':5.55, 'details':'آخر'}
    ];
    final original = utf8.encode(jsonEncode(source));
    final spool = await BoundedSnapshotSpool.create(source, privateDirectory: dir);
    try {
      expect(spool.totalBytes, original.length);
      expect(await spool.file.readAsBytes(), orderedEquals(original));
      var seen = <int>[];
      for (var offset = 0; offset < spool.totalBytes; offset += 64 * 1024) {
        seen.addAll(await spool.read(offset,
            min(spool.totalBytes - offset, 64 * 1024)));
      }
      expect(sha256.convert(seen).toString(), spool.sha256Digest);
      expect(spool.peakWriterBytes, lessThanOrEqualTo(64*1024));
    } finally {
      await spool.dispose();
    }
  });

  test('bounded overflow rejects and deletes partial files without exposing data', () async {
    final source = syntheticFixture(repeated: 100);
    await expectLater(
      BoundedSnapshotSpool.create(source, privateDirectory: dir,
          maxAllowedBytes: 1024),
      throwsA(isA<FormatException>()),
    );
    expect(await dir.list().toList(), isEmpty);
  });

  test('invalid JSON keys fail closed without retaining an orphan lease', () async {
    final source = syntheticFixture();
    source['unknown'] = {42: 'not a JSON key'};
    await expectLater(BoundedSnapshotSpool.create(source, privateDirectory: dir),
        throwsA(isA<FormatException>()));
    expect(await dir.list().toList(), isEmpty);
  });

  test('read bounds and cleanup do not leak a temporary financial file', () async {
    final spool = await BoundedSnapshotSpool.create(
        syntheticFixture(), privateDirectory: dir);
    expect(await spool.file.exists(), true);
    await expectLater(spool.read(-1, 10), throwsRangeError);
    await expectLater(spool.read(0, spool.totalBytes + 1), throwsRangeError);
    await spool.dispose();
    expect(await spool.file.exists(), false);
    expect(await dir.list().toList(), isEmpty);
  });

  test('large persisted lease does not retain a full encoded Uint8List in Dart', () async {
    final spool = await BoundedSnapshotSpool.create(
        syntheticFixture(repeated: 10000), privateDirectory: dir);
    try {
      expect(spool.totalBytes, greaterThan(1024*1024));
      expect(spool.peakWriterBytes, lessThanOrEqualTo(64*1024));
      final first = await spool.read(0, 64*1024);
      expect(first.length, 64*1024);
      expect((await spool.file.stat()).size, spool.totalBytes);
    } finally {
      await spool.dispose();
    }
  });
}
