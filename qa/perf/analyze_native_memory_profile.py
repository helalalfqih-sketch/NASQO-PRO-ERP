#!/usr/bin/env python3
"""Validate *measured* native Dart host allocation deltas without inventing passes.

Consumes six isolated per-process Linux VmHWM runs. This is deliberately not
an Android/SQLite profile and cannot close PERF-001 by itself.
"""
import json
import pathlib
import sys

def last_json(path: pathlib.Path) -> dict:
    for line in reversed(path.read_text(encoding="utf-8").splitlines()):
        try:
            obj = json.loads(line.strip())
            if isinstance(obj, dict) and obj.get("mode") in {"legacy", "bounded"}:
                return obj
        except json.JSONDecodeError:
            continue
    raise AssertionError(f"No complete benchmark JSON: {path}")

def main(folder: pathlib.Path) -> None:
    samples = []
    for rows in (10_000, 50_000, 100_000):
        legacy = last_json(folder / f"legacy-{rows}.json")
        bounded = last_json(folder / f"bounded-{rows}.json")
        for mode, obj in (("legacy", legacy), ("bounded", bounded)):
            assert obj["mode"] == mode and obj["rows"] == rows
            assert obj["result"] == "PASS" and obj["snapshotBytes"] > 0
            assert obj["peakVmHwmKiB"] >= obj["initialVmHwmKiB"] > 0
            assert len(obj["sha256"]) == 64
        assert legacy["sha256"] == bounded["sha256"], f"Financial/JSON byte digest drift at {rows}"
        assert legacy["snapshotBytes"] == bounded["snapshotBytes"], f"Byte length drift at {rows}"
        assert legacy["retainedFullEncodedHeapBytes"] == legacy["snapshotBytes"]
        assert bounded["retainedFullEncodedHeapBytes"] == 0
        assert 0 < bounded["writerPeakBytes"] <= 64 * 1024
        delta_kib = legacy["peakVmHwmKiB"] - bounded["peakVmHwmKiB"]
        samples.append({
            "rows": rows,
            "sameExactSha256": True,
            "sameSerializedByteLength": True,
            "jsonBytes": legacy["snapshotBytes"],
            "legacyVmHwmKiB": legacy["peakVmHwmKiB"],
            "boundedVmHwmKiB": bounded["peakVmHwmKiB"],
            "deltaVmHwmKiB": delta_kib,
            "legacyAdditionalVmHwmKiB": legacy["peakOverFixtureKiB"],
            "boundedAdditionalVmHwmKiB": bounded["peakOverFixtureKiB"],
            "newNativeWriterPeakBytes": bounded["writerPeakBytes"],
            "comparativeStatus": (
                "REDUCED_OBSERVED_HOST_RSS" if delta_kib > 0
                else "NO_OBSERVED_HOST_RSS_REDUCTION"
            ),
        })
    result = {
        "method": "separate Dart VM processes; Linux /proc/self/status VmHWM",
        "source": "deterministic synthetic data only",
        "allExactJsonAndFinancialHashesMatch": True,
        "allNativeBufferCapsPassed": True,
        "samples": samples,
        "limitations": [
            "No Android device Profile-mode measurements",
            "ReadSnapshot domain Map still allocated by existing LocalSnapshotAdapter",
            "VmHWM is whole-process RSS; GC and runtime startup differences remain",
            "Results do not prove startup latency, SQLite transaction time or frame timing",
        ],
        "PERF001PermanentClosure": "NOT_ESTABLISHED",
    }
    (folder / "host-memory-comparison.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: analyze_native_memory_profile.py PATH")
    main(pathlib.Path(sys.argv[1]))
