/// Unified operation lifecycle states (IAIL::V19.0):
/// IDLE -> VALIDATING -> RUNNING -> SUCCESS / FAILURE / CANCELLED.
enum OperationStatus {
  idle,
  validating,
  running,
  success,
  failure,
  cancelled,
}

class OperationState {
  const OperationState({
    required this.status,
    this.operationKey,
    this.message,
    this.committed = false,
    this.progress,
  });

  static const idle = OperationState(status: OperationStatus.idle);

  final OperationStatus status;
  final String? operationKey;
  final String? message;

  /// True once an authoritative database/financial transaction has committed.
  /// Cancellation is strictly disallowed after [committed] becomes true.
  final bool committed;

  /// Determinate progress in [0.0, 1.0] ONLY when actual progress data exists;
  /// `null` for indeterminate operations.
  final double? progress;

  bool get isInFlight =>
      status == OperationStatus.validating || status == OperationStatus.running;
}

/// Lightweight, duplicate-submission-safe operation lifecycle controller.
/// Preserves transaction atomicity: UI feedback/cancellation never mutates
/// financial records or falsely cancels an already-committed transaction.
class OperationLifecycleController {
  OperationState _state = OperationState.idle;
  final Set<String> _inFlightKeys = <String>{};

  OperationState get state => _state;
  bool isBusy(String key) => _inFlightKeys.contains(key);

  /// Begins validation for [key]. Returns `false` if [key] is already in-flight
  /// (duplicate-submission protection).
  bool beginValidation(String key, {String? message}) {
    if (_inFlightKeys.contains(key)) return false;
    _inFlightKeys.add(key);
    _state = OperationState(
      status: OperationStatus.validating,
      operationKey: key,
      message: message,
    );
    return true;
  }

  void markRunning(String key, {String? message, double? progress}) {
    if (!_inFlightKeys.contains(key)) return;
    final clamped = progress == null ? null : progress.clamp(0.0, 1.0);
    _state = OperationState(
      status: OperationStatus.running,
      operationKey: key,
      message: message,
      committed: _state.committed,
      progress: clamped,
    );
  }

  /// Marks that the authoritative transaction has committed and can no longer
  /// be cancelled.
  void markCommitted(String key) {
    if (_state.operationKey != key) return;
    _state = OperationState(
      status: _state.status,
      operationKey: key,
      message: _state.message,
      committed: true,
      progress: _state.progress,
    );
  }

  void completeSuccess(String key, {String? message}) {
    _inFlightKeys.remove(key);
    _state = OperationState(
      status: OperationStatus.success,
      operationKey: key,
      message: message,
      committed: true,
      progress: 1.0,
    );
  }

  void completeFailure(String key, {required String message}) {
    _inFlightKeys.remove(key);
    _state = OperationState(
      status: OperationStatus.failure,
      operationKey: key,
      message: message,
      committed: _state.committed,
    );
  }

  /// Attempts to cancel [key]. Always returns `false` if the transaction has
  /// already committed so the UI never implies an irreversible commit was undone.
  bool cancel(String key, {String? message}) {
    if (!_inFlightKeys.contains(key)) return false;
    if (_state.operationKey == key && _state.committed) return false;
    _inFlightKeys.remove(key);
    _state = OperationState(
      status: OperationStatus.cancelled,
      operationKey: key,
      message: message ?? 'تم إلغاء العملية.',
      committed: false,
    );
    return true;
  }

  void reset() {
    if (_inFlightKeys.isNotEmpty) return;
    _state = OperationState.idle;
  }
}
