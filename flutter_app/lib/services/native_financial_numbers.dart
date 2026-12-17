import 'dart:convert';

/// Shared native financial number contract. Text is validated before grouping
/// separators are removed; machine-generated historical exponent notation is
/// permitted only at an explicitly historical boundary.
class NativeFinancialNumbers {
  static final _plain = RegExp(r'^[+-]?(?:[0-9]+(?:[.٫][0-9]*)?|[.٫][0-9]+)$');
  static final _western = RegExp(r'^[+-]?[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]*)?$');
  static final _arabic = RegExp(r'^[+-]?[0-9]{1,3}(?:٬[0-9]{3})+(?:٫[0-9]*)?$');
  static final _scientific = RegExp(r'^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)[eE][+-]?[0-9]+$');
  static final _jsonNumber = RegExp(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?');
  static const errorMessage = 'قيمة مالية غير صالحة أو لا يمكن تمثيلها بالدقة المطلوبة.';

  /// Operational amounts are already denominated in hundredths. Converting
  /// back to the original units distinguishes decimal cents from excess
  /// precision without a floating-point tolerance around every cent.
  static int minorUnits(Object? value, {bool allowZero = false}) {
    if (value is! num || !value.isFinite || value < 0 || value > 10000000000 ||
        (!allowZero && value == 0)) {
      throw ArgumentError('Invalid amount');
    }
    final minor = (value * 100).round();
    if (minor / 100 != value) {
      throw ArgumentError('Amount requires at most two decimal places');
    }
    return minor;
  }

  static num parse(Object? raw, {bool historical = false}) {
    if (raw is num) return requireNumber(raw);
    if (raw is! String || raw.length > 256) {
      throw const FormatException(errorMessage);
    }
    final normalized = raw.trim().replaceAllMapped(
      RegExp(r'[٠-٩۰-۹]'), (m) {
        final unit = m.group(0)!.codeUnitAt(0);
        return (unit >= 0x06f0 ? unit - 0x06f0 : unit - 0x0660).toString();
      },
    );
    if (!_plain.hasMatch(normalized) &&
        !_western.hasMatch(normalized) &&
        !_arabic.hasMatch(normalized) &&
        !(historical && _scientific.hasMatch(normalized))) {
      throw const FormatException(errorMessage);
    }
    final token = normalized.replaceAll(',', '').replaceAll('٬', '').replaceAll('٫', '.');
    final value = num.tryParse(token);
    if (value == null) throw const FormatException(errorMessage);
    _requireTokenIdentity(token, value.toDouble());
    return requireNumber(value);
  }

  /// Native REAL and cross-runtime values must retain their decimal identity
  /// when represented as a double; do not coerce text or nonfinite numbers.
  static num requireNumber(Object? raw) {
    if (raw is! num || !raw.isFinite) {
      throw const FormatException(errorMessage);
    }
    _requireTokenIdentity(raw.toString(), raw.toDouble());
    return raw;
  }

  static void _requireTokenIdentity(String original, double value) {
    if (!value.isFinite ||
        _DecimalToken.parse(original).identity != _DecimalToken.parse(value.toString()).identity) {
      throw const FormatException(errorMessage);
    }
  }

  /// JSON syntax is validated by jsonDecode. Scan the original number tokens
  /// separately, skipping quoted/escaped strings. No rounded decoded value
  /// can stand in for the original numeric token. Exponent text is compared
  /// without expanding it into enormous decimal strings.
  static void validateJsonNumberTokens(String source) {
    var index = 0;
    while (index < source.length) {
      final c = source.codeUnitAt(index);
      if (c == 34) {
        index++;
        while (index < source.length) {
          final next = source.codeUnitAt(index++);
          if (next == 92) {
            index++;
          } else if (next == 34) {
            break;
          }
        }
      } else if (c == 45 || (c >= 48 && c <= 57)) {
        final match = _jsonNumber.matchAsPrefix(source, index);
        if (match == null) throw const FormatException(errorMessage);
        final token = match.group(0)!;
        final value = double.tryParse(token);
        if (value == null) throw const FormatException(errorMessage);
        _requireTokenIdentity(token, value);
        index = match.end;
      } else {
        index++;
      }
    }
  }

  static dynamic decodeJson(String source) {
    final decoded = jsonDecode(source);
    validateJsonNumberTokens(source);
    return decoded;
  }
}

/// A bounded decimal token is represented by significant digits and power of
/// ten. Parsing tokens does not round, convert coefficients to double, or
/// expand scientific notation.
class _DecimalToken {
  const _DecimalToken(this.digits, this.power);
  final String digits;
  final int power;
  String get identity => '${digits}e$power';

  static final _pattern = RegExp(
    r'^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$',
  );
  static final _leading = RegExp(r'^0+');
  static final _trailing = RegExp(r'0+$');

  factory _DecimalToken.parse(String token) {
    final match = _pattern.firstMatch(token);
    if (match == null || match.end != token.length) {
      throw const FormatException(NativeFinancialNumbers.errorMessage);
    }
    final fraction = match.group(3) ?? match.group(4) ?? '';
    final exponent = int.tryParse(match.group(5) ?? '0');
    // This bounds hostile machine exponents, not legitimate finite values:
    // a double's nonzero decimal exponent range is much smaller.
    if (exponent == null || exponent < -1000000 || exponent > 1000000) {
      throw const FormatException(NativeFinancialNumbers.errorMessage);
    }
    final digits = ((match.group(2) ?? '0') + fraction).replaceFirst(_leading, '');
    if (digits.isEmpty) return const _DecimalToken('0', 0);
    final significant = digits.replaceFirst(_trailing, '');
    final sign = match.group(1) == '-' ? '-' : '';
    return _DecimalToken('$sign$significant',
        exponent - fraction.length + digits.length - significant.length);
  }
}

/// Exact decimal accumulation for reports. Keep historical fractional
/// precision; conversion to the existing double result contract is checked
/// once at the report boundary, never after each summand.
class NativeReportDecimal {
  NativeReportDecimal._(this._coefficient, this._power);
  final BigInt _coefficient;
  final int _power;
  static final _ten = BigInt.from(10);
  static final zero = NativeReportDecimal._(BigInt.zero, 0);

  factory NativeReportDecimal.fromNumber(num number) {
    final checked = NativeFinancialNumbers.requireNumber(number);
    final parts = _DecimalToken.parse(checked.toString());
    return NativeReportDecimal._(BigInt.parse(parts.digits), parts.power);
  }

  static NativeReportDecimal converted(num amount, num rate) {
    if (!rate.isFinite || rate <= 0) {
      throw const FormatException('سعر الصرف في التقرير غير صالح.');
    }
    return NativeReportDecimal.fromNumber(amount) *
        NativeReportDecimal.fromNumber(rate);
  }

  NativeReportDecimal operator +(NativeReportDecimal other) {
    final power = _power < other._power ? _power : other._power;
    return NativeReportDecimal._(
      _coefficient * _ten.pow(_power - power) +
          other._coefficient * _ten.pow(other._power - power),
      power,
    );
  }

  NativeReportDecimal operator -(NativeReportDecimal other) =>
      this + NativeReportDecimal._(-other._coefficient, other._power);

  NativeReportDecimal operator *(NativeReportDecimal other) =>
      NativeReportDecimal._(
        _coefficient * other._coefficient, _power + other._power,
      );

  bool get isNegative => _coefficient.isNegative;
  bool get isPositive => _coefficient > BigInt.zero;
  NativeReportDecimal get absolute =>
      NativeReportDecimal._(_coefficient.abs(), _power);

  /// Canonical fixed-point text for authoritative report output/serialization.
  /// No binary floating-point conversion, exponent notation, or display rounding.
  String toExactString() {
    if (_coefficient == BigInt.zero) return '0';
    final digits = _coefficient.abs().toString();
    final point = digits.length + _power;
    final unsigned = _power >= 0
        ? '$digits${'0' * _power}'
        : (point <= 0
            ? '0.${'0' * -point}$digits'
            : '${digits.substring(0, point)}.${digits.substring(point)}');
    final canonical = unsigned.contains('.')
        ? unsigned.replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '')
        : unsigned;
    return isNegative ? '-$canonical' : canonical;
  }

  /// Exact half-up rounding to 2-decimal minor units using arbitrary-precision
  /// BigInt arithmetic (never overflows 64-bit int or uses binary float math).
  /// Divide by an optional quantity before rounding the final weighted cost.
  BigInt roundHalfUpMinorBigInt({NativeReportDecimal? divideBy}) {
    if (divideBy != null && !divideBy.isPositive) {
      throw ArgumentError('Invalid valuation denominator');
    }
    if (_coefficient == BigInt.zero) return BigInt.zero;
    final shift = _power + 2 - (divideBy?._power ?? 0);
    final numerator = _coefficient.abs() * (shift > 0 ? _ten.pow(shift) : BigInt.one);
    final denominator = (divideBy?._coefficient ?? BigInt.one) *
        (shift < 0 ? _ten.pow(-shift) : BigInt.one);
    final rounded = (numerator + denominator ~/ BigInt.two) ~/ denominator;
    return isNegative ? -rounded : rounded;
  }

  factory NativeReportDecimal.fromMinorBigInt(BigInt minor) {
    if (minor == BigInt.zero) return zero;
    return NativeReportDecimal._(minor, -2);
  }

  factory NativeReportDecimal.fromMinor(int minor) =>
      NativeReportDecimal.fromMinorBigInt(BigInt.from(minor));

  /// Legacy numeric adapters reject loss. Prefer the exact report fields.
  double toDouble() {
    if (_coefficient == BigInt.zero) return 0.0;
    final token = '${_coefficient}e$_power';
    final value = double.tryParse(token);
    if (value == null) throw const FormatException(NativeFinancialNumbers.errorMessage);
    NativeFinancialNumbers._requireTokenIdentity(token, value);
    return value;
  }
}
