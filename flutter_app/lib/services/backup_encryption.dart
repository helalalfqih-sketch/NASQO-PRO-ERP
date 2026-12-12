import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';
import 'package:cryptography/cryptography.dart';

/// Versioned authenticated backup envelope. The recovery key must be
/// generated securely and retained separately from the backup.
class BackupEncryption {
  static final _cipher = AesGcm.with256bits();
  static final _aad = utf8.encode('NASQO-DRIVE-BACKUP-V1');
  static const maxPlaintext = 32 * 1024 * 1024;
  static int get headerLength => _aad.length;
  static int get envelopeOverhead => headerLength + 12 + 16;
  static int get maxEnvelope => maxPlaintext + envelopeOverhead;
  // The Android document provider bounds the entire portable file.
  static const maxPortableBytes = 128 * 1024 * 1024;

  static bool hasEnvelopeHeader(Uint8List bytes) {
    if (bytes.length < _aad.length) return false;
    for (var i = 0; i < _aad.length; i++) {
      if (bytes[i] != _aad[i]) return false;
    }
    return true;
  }

  static Future<SecretKey> newRecoveryKey() => _cipher.newSecretKey();

  static Future<String> exportRecoveryKey(SecretKey key) async {
    final bytes = await key.extractBytes();
    if (bytes.length != 32) throw ArgumentError('Invalid recovery key length');
    return base64UrlEncode(bytes);
  }

  static SecretKey importRecoveryKey(String encoded) {
    final value = encoded.trim();
    if (value.length != 44) throw const FormatException('Invalid recovery key format');
    final bytes = base64Url.decode(value);
    if (bytes.length != 32 || base64UrlEncode(bytes) != value) {
      throw const FormatException('Invalid recovery key');
    }
    return SecretKey(bytes);
  }

  // Reuse the authenticated V1 wire format and keep Drive's lower limits.
  // Keep the CPU work off the Flutter UI isolate. Only a byte key is
  // transferred, never a widget context, key prompt or database handle.
  static Future<Uint8List> encryptPortable(Uint8List bytes, SecretKey key) async {
    if (bytes.isEmpty || bytes.length > maxPortableBytes - envelopeOverhead) {
      throw const FormatException('حجم البيانات يتجاوز حد النسخة المشفّرة');
    }
    final raw = await key.extractBytes();
    return Isolate.run(() => _encrypt(bytes, SecretKey(raw), maxPortableBytes));
  }

  static Future<Uint8List> decryptPortable(Uint8List bytes, SecretKey key) async {
    if (bytes.length <= envelopeOverhead || bytes.length > maxPortableBytes) {
      throw const FormatException('حجم النسخة المشفّرة غير صالح');
    }
    final raw = await key.extractBytes();
    return Isolate.run(() => _decrypt(bytes, SecretKey(raw), maxPortableBytes));
  }

  static Future<Uint8List> encrypt(Uint8List bytes, SecretKey key) =>
      _encrypt(bytes, key, maxEnvelope);

  static Future<Uint8List> _encrypt(Uint8List bytes, SecretKey key, int limit) async {
    if (bytes.isEmpty || bytes.length > limit - envelopeOverhead) {
      throw ArgumentError('Invalid backup size');
    }
    final box = await _cipher.encrypt(bytes, secretKey: key, aad: _aad);
    return Uint8List(bytes.length + envelopeOverhead)
      ..setAll(0, _aad)
      ..setAll(headerLength, box.nonce)
      ..setAll(headerLength + 12, box.mac.bytes)
      ..setAll(envelopeOverhead, box.cipherText);
  }

  static Future<Uint8List> decrypt(Uint8List bytes, SecretKey key) =>
      _decrypt(bytes, key, maxEnvelope);

  static Future<Uint8List> _decrypt(Uint8List bytes, SecretKey key, int limit) async {
    final offset = headerLength;
    if (bytes.length <= envelopeOverhead || bytes.length > limit) {
      throw const FormatException('Invalid encrypted backup size');
    }
    for (var i = 0; i < offset; i++) {
      if (bytes[i] != _aad[i]) {
        throw const FormatException('Unsupported encrypted backup format');
      }
    }
    final box = SecretBox(
      Uint8List.sublistView(bytes, envelopeOverhead),
      nonce: bytes.sublist(offset, offset + 12),
      mac: Mac(bytes.sublist(offset + 12, offset + 28)),
    );
    final plain = await _cipher.decrypt(box, secretKey: key, aad: _aad);
    return plain is Uint8List ? plain : Uint8List.fromList(plain);
  }
}
