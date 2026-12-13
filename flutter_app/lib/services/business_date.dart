import 'package:timezone/data/latest_all.dart' as database;
import 'package:timezone/timezone.dart' as tz;

const defaultBusinessTimeZone = 'Asia/Aden';

bool _initialized = false;

tz.Location _location(String name) {
  if (!_initialized) {
    database.initializeTimeZones();
    _initialized = true;
  }
  return tz.getLocation(name);
}

/// Only an absent legacy profile uses the default. A damaged explicit profile
/// must never move a transaction into another accounting period.
String businessTimeZone(Map<String, dynamic> settings) {
  if (!settings.containsKey('businessProfile')) return defaultBusinessTimeZone;
  final profile = settings['businessProfile'];
  final zone = profile is Map ? profile['timezone'] : null;
  if (zone is! String || zone.isEmpty) {
    throw StateError('تعذر تحديد المنطقة الزمنية للنشاط.');
  }
  try {
    _location(zone);
    return zone;
  } catch (_) {
    throw StateError('تعذر تحديد المنطقة الزمنية للنشاط.');
  }
}

/// Convert an instant once. Never reinterpret a historical document date or
/// replace the UTC timestamp retained for audit and idempotent retries.
String businessDate({DateTime? instant, String timeZone = defaultBusinessTimeZone}) {
  final local = tz.TZDateTime.from(instant ?? DateTime.now(), _location(timeZone));
  return '${local.year.toString().padLeft(4, '0')}-'
      '${local.month.toString().padLeft(2, '0')}-'
      '${local.day.toString().padLeft(2, '0')}';
}
