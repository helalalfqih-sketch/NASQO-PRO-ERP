import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:nasqo_pro_erp/hybrid/bounded_snapshot_spool.dart';

/// Benchmark source: deterministic *synthetic* in-memory accounting snapshot.
/// Each mode runs in a fresh Dart process so Linux VmHWM has distinct scope.
/// This is host-side allocation evidence, NOT an Android device Profile test.
int peakRssKiB() {
  final status = File('/proc/self/status').readAsStringSync();
  final m = RegExp(r'^VmHWM:\s*(\d+)\s*kB', multiLine: true)
      .firstMatch(status);
  if (m == null) throw StateError('Linux VmHWM is unavailable');
  return int.parse(m.group(1)!);
}

Map<String, dynamic> fixture(int records) {
  final suffix = List.filled(100, 'ح').join();
  return {
    'workspaceId': 'local-erp-workspace',
    'workspace': {'id':'local-erp-workspace','companyName':'نسقو QA','defaultCurrency':'ريال'},
    'currencies': [{'code':'YER','name':'ريال','rate':1}, {'code':'USD','name':'USD','rate':0.000125}],
    'accountGroups': <dynamic>[],
    'accounts': [{'id':'1','openingBalance':12345.67,'currency':'YER'}],
    'cashboxes': <dynamic>[],
    'ledger': [
      for (var i=0; i<records; i++)
        {'id':'SYN-$i','kind':'invoice','entryNumber':i,
         'amount':12345.6789,'currency':'YER','exchangeRate':0.000125,
         'debitMinor':123456789, 'creditMinor':123456789,
         'documentNumber':'SYN-2026/$i',
         'details':'إيصال تجريبي $i / المصدر الأصلي $suffix'}
    ],
    'warehouses': <dynamic>[],
    'inventory': <dynamic>[],
    'snapshotVersion':11,
  };
}

Future<void> main(List<String> args) async {
  if (args.length != 2 || !{'legacy','bounded'}.contains(args[0])) {
    throw ArgumentError('Usage: native_snapshot_memory_profile.dart legacy|bounded 10000|50000|100000');
  }
  final mode = args[0];
  final rows = int.parse(args[1]);
  if (!{10000, 50000, 100000}.contains(rows)) {
    throw ArgumentError('Only predefined synthetic row counts supported');
  }
  final rssInitial = peakRssKiB();
  final stopwatch = Stopwatch()..start();
  final map = fixture(rows);
  final rssAfterFixture = peakRssKiB();
  late String digest;
  late int totalBytes;
  int writerBufferBytes = 0;
  int retainedNativeEncodedHeapBytes = 0;
  if (mode == 'legacy') {
    final json = jsonEncode(map);
    final bytes = Uint8List.fromList(utf8.encode(json));
    totalBytes = bytes.length;
    digest = sha256.convert(bytes).toString();
    retainedNativeEncodedHeapBytes = bytes.length;
    // Prevent the VM from treating the original materialization as dead.
    if (bytes.isEmpty) throw StateError('Unexpected empty legacy snapshot');
  } else {
    final tmp = await Directory.systemTemp.createTemp('nasqo-native-heap-profile-');
    try {
      final spool = await BoundedSnapshotSpool.create(
          map, privateTestDirectory: tmp);
      try {
        totalBytes = spool.totalBytes;
        digest = spool.sha256Digest;
        writerBufferBytes = spool.peakWriterBytes;
        final stat = await spool.file.stat();
        if (stat.size != totalBytes) {
          throw StateError('Private snapshot file length mismatch');
        }
      } finally {
        await spool.dispose();
      }
    } finally {
      await tmp.delete(recursive: true);
    }
  }
  stopwatch.stop();
  final rssPeak = peakRssKiB();
  final result = {
    'result':'PASS','source':'synthetic_dart_host_only',
    'mode':mode, 'rows':rows,'snapshotBytes':totalBytes,
    'sha256':digest,'initialVmHwmKiB':rssInitial,
    'afterFixtureVmHwmKiB':rssAfterFixture,
    'peakVmHwmKiB':rssPeak,
    'peakOverInitialKiB':rssPeak-rssInitial,
    'peakOverFixtureKiB':rssPeak-rssAfterFixture,
    'writerPeakBytes':writerBufferBytes,
    'retainedFullEncodedHeapBytes':retainedNativeEncodedHeapBytes,
    'elapsedMs':stopwatch.elapsedMilliseconds,
    'limitations': [
      'Synthetic Dart host snapshots; not SQLite readSnapshot allocation profile',
      'Linux process VmHWM is an observed process high-water mark, not Dart heap telemetry',
      'Separate VM runs can differ due to GC/JIT; compare values as measurements, not guaranteed regression threshold',
      'Native domain Map still materialized in both modes'
    ],
  };
  stdout.writeln(jsonEncode(result));
}
