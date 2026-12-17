import 'package:flutter/services.dart';

/// Semantic Android haptic categories for NASQO PRO ERP (IAIL::V19.0).
/// Never trigger [confirmation] before authoritative operation completion.
enum HapticSemantic {
  selection,
  confirmation,
  warning,
  failure,
}

typedef NativeHapticInvoker = Future<void> Function(HapticSemantic semantic);

/// Centralized native haptic coordinator:
/// - Uses Flutter's built-in [HapticFeedback] (zero extra dependencies).
/// - Respects centralized user preference ([enabled]).
/// - Rate-limits repeated triggers per semantic category to protect battery
///   and prevent vibration storms during rapid input.
class NativeHaptics {
  NativeHaptics({
    this.minIntervalMs = 60,
    NativeHapticInvoker? invoker,
    int Function()? nowMs,
  })  : _invoker = invoker ?? _defaultInvoker,
        _nowMs = nowMs ?? (() => DateTime.now().millisecondsSinceEpoch);

  static final NativeHaptics instance = NativeHaptics();

  final int minIntervalMs;
  final NativeHapticInvoker _invoker;
  final int Function() _nowMs;

  bool _enabled = true;
  final Map<HapticSemantic, int> _lastFiredMs = <HapticSemantic, int>{};

  bool get enabled => _enabled;

  void setEnabled(bool value) {
    _enabled = value;
  }

  static HapticSemantic? parseCategory(String? raw) {
    return switch (raw) {
      'selection' || 'light' || 'pin' => HapticSemantic.selection,
      'confirmation' || 'success' => HapticSemantic.confirmation,
      'warning' || 'drop' => HapticSemantic.warning,
      'failure' || 'error' => HapticSemantic.failure,
      _ => null,
    };
  }

  /// Triggers native haptic feedback if enabled and not throttled.
  /// Returns `true` if dispatched, `false` if suppressed or unavailable.
  Future<bool> trigger(HapticSemantic semantic) async {
    if (!_enabled) return false;
    final now = _nowMs();
    final previous = _lastFiredMs[semantic];
    if (previous != null && (now - previous) < minIntervalMs) {
      return false;
    }
    _lastFiredMs[semantic] = now;
    try {
      await _invoker(semantic);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> triggerByName(String? category) {
    final semantic = parseCategory(category);
    if (semantic == null) return Future<bool>.value(false);
    return trigger(semantic);
  }

  static Future<void> _defaultInvoker(HapticSemantic semantic) {
    return switch (semantic) {
      HapticSemantic.selection => HapticFeedback.selectionClick(),
      HapticSemantic.confirmation => HapticFeedback.lightImpact(),
      HapticSemantic.warning => HapticFeedback.mediumImpact(),
      HapticSemantic.failure => HapticFeedback.heavyImpact(),
    };
  }
}
