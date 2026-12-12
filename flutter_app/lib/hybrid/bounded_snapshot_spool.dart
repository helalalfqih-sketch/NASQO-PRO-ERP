import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

/// A single immutable, app-private, short-lived transfer. Unlike the original
/// Uint8List.fromList(utf8.encode(jsonEncode(snapshot))), no full encoded JSON
/// string or full encoded Uint8List is retained by the native bridge.
///
/// NOTE: readSnapshot() still assembles its domain map before this writer.
/// This removes its *second and third* full-size native allocations; it does
/// not claim that the domain-map allocation itself has been eliminated.
class BoundedSnapshotSpool {
  BoundedSnapshotSpool._(
    this.file, this.totalBytes, this.sha256Digest, this.peakWriterBytes);

  static const int maxBytes = 128 * 1024 * 1024;
  static const int maxWriterBytes = 64 * 1024;
  static const int maxStringCodeUnits = 4096;
  static const String _prefix = 'nasqo-snapshot-';
  // Concurrent begins share the same startup sweep before either may create
  // a new file. Otherwise an older begin could delete a newer .partial file.
  static Future<void>? _startupSweep;

  final File file;
  final int totalBytes;
  final String sha256Digest;
  /// Max native staging bytes measured by this writer (not process RSS).
  final int peakWriterBytes;

  static String _uniqueId() {
    final random = Random.secure();
    return List.generate(16, (_) => random.nextInt(256)
        .toRadixString(16).padLeft(2, '0')).join();
  }

  /// Caller must supply an app-private cache directory. The Android adapter
  /// derives it from its private SQLite root; test runners supply disposable
  /// directories, so this pure byte writer does not import Flutter/sqflite.
  static Future<Directory> _privateDirectory(Directory directory) async {
    await directory.create(recursive: true);
    return directory;
  }

  static Future<void> _cleanup(Directory dir) async {
    final initial = _startupSweep;
    if (initial == null) {
      // Store the pending Future synchronously; concurrent callers cannot
      // create their own partial files until this sweep has completed.
      final first = _sweep(dir, removeAll: true);
      _startupSweep = first;
      await first;
    } else {
      await initial;
      await _sweep(dir, removeAll: false);
    }
  }

  static Future<void> _sweep(Directory dir, {required bool removeAll}) async {
    final now = DateTime.now().toUtc();
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is! File || !p.basename(entity.path).startsWith(_prefix)) {
        continue;
      }
      try {
        final age = now.difference((await entity.stat()).modified.toUtc());
        if (removeAll || age > const Duration(minutes: 6)) {
          await entity.delete();
        }
      } on FileSystemException {
        // A file from a cancelled lease cannot regain a valid token even if
        // cleanup fails. Subsequent private sweeps will retry its deletion.
      }
    }
  }

  /// Serialize JSON values in original Map/List insertion order. Splitting
  /// string values at a UTF-16 surrogate boundary is forbidden; per-fragment
  /// escaping preserves exactly the bytes that jsonEncode() would produce.
  static Iterable<String> _fragments(Object? value) sync* {
    if (value is Map) {
      yield '{';
      var first = true;
      for (final entry in value.entries) {
        if (entry.key is! String) {
          throw const FormatException('Snapshot JSON key is not a string');
        }
        if (!first) yield ',';
        first = false;
        yield* _fragments(entry.key as String);
        yield ':';
        yield* _fragments(entry.value);
      }
      yield '}';
    } else if (value is List) {
      yield '[';
      var first = true;
      for (final item in value) {
        if (!first) yield ',';
        first = false;
        yield* _fragments(item);
      }
      yield ']';
    } else if (value is String && value.length > maxStringCodeUnits) {
      yield '"';
      for (var start = 0; start < value.length;) {
        var end = min(start + maxStringCodeUnits, value.length);
        // Never split a valid surrogate pair into separate encodings.
        if (end < value.length && end > start &&
            _isHighSurrogate(value.codeUnitAt(end - 1)) &&
            _isLowSurrogate(value.codeUnitAt(end))) {
          end--;
        }
        final part = jsonEncode(value.substring(start, end));
        yield part.substring(1, part.length - 1);
        start = end;
      }
      yield '"';
    } else {
      yield jsonEncode(value);
    }
  }

  static bool _isHighSurrogate(int value) =>
      value >= 0xd800 && value <= 0xdbff;
  static bool _isLowSurrogate(int value) =>
      value >= 0xdc00 && value <= 0xdfff;

  static Future<BoundedSnapshotSpool> create(
      Map<String, dynamic> snapshot, {
      required Directory privateDirectory,
      int maxAllowedBytes = maxBytes,
    }) async {
    final directory = await _privateDirectory(privateDirectory);
    await _cleanup(directory);
    final id = _uniqueId();
    var partial = File(p.join(directory.path, '$_prefix$id.partial'));
    final finalFile = File(p.join(directory.path, '$_prefix$id.bin'));
    RandomAccessFile? output;
    final accumulator = BytesBuilder(copy: false);
    var total = 0;
    var peak = 0;
    Digest? finalDigest;
    final hasher = sha256.startChunkedConversion(
      ChunkedConversionSink<Digest>.withCallback((digests) {
        if (digests.length != 1) {
          throw const FormatException('Unexpected SHA-256 digest count');
        }
        finalDigest = digests.single;
      }),
    );
    try {
      output = await partial.open(mode: FileMode.writeOnly);
      Future<void> flush() async {
        if (accumulator.isEmpty) return;
        final bytes = accumulator.takeBytes();
        if (bytes.isEmpty) return;
        if (total + bytes.length > maxAllowedBytes) {
          throw const FormatException('Snapshot exceeds safe transfer size');
        }
        await output!.writeFrom(bytes);
        hasher.add(bytes);
        total += bytes.length;
      }

      for (final part in _fragments(snapshot)) {
        // String tokens are capped, so each UTF-8 fragment is bounded.
        final bytes = utf8.encode(part);
        if (bytes.length > maxWriterBytes) {
          throw const FormatException('Oversized JSON serialization token');
        }
        if (accumulator.length + bytes.length > maxWriterBytes) {
          await flush();
        }
        accumulator.add(bytes);
        peak = max(peak, accumulator.length);
      }
      await flush();
      hasher.close();
      if (total == 0 || total > maxAllowedBytes || finalDigest == null) {
        throw const FormatException('Invalid serialized snapshot');
      }
      await output.flush();
      await output.close();
      output = null;
      partial = await partial.rename(finalFile.path);
      return BoundedSnapshotSpool._(
          partial, total, finalDigest.toString(), peak);
    } catch (_) {
      if (output != null) {
        try { await output.close(); } catch (_) {}
      }
      try {
        if (await partial.exists()) await partial.delete();
      } catch (_) {}
      rethrow;
    }
  }

  Future<Uint8List> read(int offset, int length) async {
    if (offset < 0 || length <= 0 || offset + length > totalBytes) {
      throw RangeError('Snapshot page is outside the lease');
    }
    final input = await file.open(mode: FileMode.read);
    try {
      await input.setPosition(offset);
      final bytes = await input.read(length);
      if (bytes.length != length) {
        throw const FormatException('Incomplete private snapshot page');
      }
      return bytes;
    } finally {
      await input.close();
    }
  }

  Future<void> dispose() async {
    try {
      if (await file.exists()) await file.delete();
    } on FileSystemException {
      // Do not leave the failed lease usable: caller invalidates its token
      // before invoking disposal. A later private-cache sweep also cleans it.
    }
  }
}
