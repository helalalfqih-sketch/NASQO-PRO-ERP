// Isolated QA-only Flutter Profile entrypoint. This file is never selected by
// production builds. It wraps the original main.dart without changing ERP code.
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'main.dart' as nasqo;

const bool _qaEnabled = bool.fromEnvironment('NASQO_QA_PROFILE', defaultValue: false);
int _frameSeq = 0;

/// FrameTiming is the Flutter build/raster timing source; Android gfxinfo is
/// collected separately for WebView/platform views. Emitting per-frame logs
/// may itself affect timing: compare identically instrumented candidates.
void main() {
  if (!kProfileMode || !_qaEnabled) {
    throw StateError('QA performance entrypoint requires Flutter Profile and NASQO_QA_PROFILE=true');
  }
  WidgetsFlutterBinding.ensureInitialized();
  SchedulerBinding.instance.addTimingsCallback((timings) {
    for (final timing in timings) {
      // No UI content, account numbers, database rows, paths, or credentials.
      final sample = <String, Object>{
        'sequence': ++_frameSeq,
        'buildUs': timing.buildDuration.inMicroseconds,
        'rasterUs': timing.rasterDuration.inMicroseconds,
        'totalUs': timing.totalSpan.inMicroseconds,
        'vsyncOverheadUs': timing.vsyncOverhead.inMicroseconds,
      };
      debugPrintSynchronously('NASQO_QA_PROFILE_FRAME ' + jsonEncode(sample));
    }
  });
  debugPrintSynchronously('NASQO_QA_PROFILE_STARTED mode=profile source=instrumented');
  nasqo.main();
}
