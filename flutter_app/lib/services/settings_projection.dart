import 'dart:convert';
import 'dart:developer' as developer;

/// Never log values, original JSON, customer identifiers or parser exceptions.
class SettingsProjection {
  SettingsProjection(this.key, this.raw);

  final String key;
  final Map<String, dynamic> raw;
  final values = <String, dynamic>{};
  final invalid = <String>{};

  static SettingsProjection decode(String key, Object? payload) {
    if (payload is String) {
      try {
        final data = jsonDecode(payload);
        if (data is Map<String, dynamic>) return SettingsProjection(key, data);
      } on FormatException {
        // Invalid JSON cannot be treated as a missing workspace.
      }
    }
    return SettingsProjection(key, {})..reject('payload');
  }

  void reject(String field) {
    invalid.add(field);
    developer.log('Invalid stored setting: $key.$field', name: 'nasqo.settings');
  }

  void select(Map<String, bool Function(dynamic)> validators) {
    for (final entry in validators.entries) {
      if (!raw.containsKey(entry.key)) continue;
      final value = raw[entry.key];
      if (entry.value(value)) {
        values[entry.key] = value;
      } else {
        reject(entry.key);
      }
    }
  }

  static Map<String, dynamic> appearance(Object? payload) {
    final projection = decode('hybridUiPreferences', payload);
    projection.select({
      'themeMode': (v) => const {'system','light','dark'}.contains(v),
      'brandColor': (v) => v is String,
      'hapticsEnabled': (v) => v is bool,
      'lastBackupIso': (v) => v is String && DateTime.tryParse(v) != null,
      for (final field in ['extendedSettings','homeTileLayout'])
        field: (v) => v is Map<String, dynamic>,
      for (final field in ['homeMetricOrder','widgetOrder','favorites',
        'readNotifIds','dismissedNotifIds'])
        field: (v) => v is List,
    });
    return projection.values;
  }

  bool get unsafe => invalid.any((field) => const {
    'payload', 'businessProfile', 'closedUntilDate', 'defaultCurrency',
    'referenceDefaults', 'cashierSettings', 'invoice_posting_roles_v1', 'readiness',
  }.contains(field));

  void requireSafe() {
    if (unsafe) {
      throw StateError('تعذّر التحقق من الإعدادات المالية. احتفظ بالبيانات واستعد نسخة سليمة قبل الترحيل.');
    }
  }
}
