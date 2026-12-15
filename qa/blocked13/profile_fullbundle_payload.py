#!/usr/bin/env python3
"""Inspect pinned synthetic FullBundle captures without altering financial data.

Gzip and bounded pages are FEASIBILITY MEASUREMENTS, not implemented bridge
transport nor real-device timing. All sample bytes are retained unmodified.
"""
import argparse
import gc
import gzip
import hashlib
import json
import os
import platform
import resource
import statistics
import time
from pathlib import Path
from zipfile import ZipFile

PIN = "7eaefb8d7e0fb1220e36d6ea975f02754f5429e469c7b74ab4b25d29d2419f16"
SIZES = (10000, 50000, 100000)
UNVERIFIED = (0, 5)
PAGE_ROWS = 500
ALLOWED_META = "/stats/lastSyncedAt"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pages_for(ledger, size=PAGE_ROWS):
    assert isinstance(ledger, list) and type(size) is int and size > 0
    return [ledger[i:i + size] for i in range(0, len(ledger), size)]


def verify_pages(original, pages):
    reconstructed = [row for page in pages for row in page]
    if reconstructed != original:
        raise AssertionError("Paged data lost or mutated authoritative journal history")
    return sha(json.dumps(reconstructed, ensure_ascii=False, separators=(",", ":")).encode())


def exact_except_timestamp(before, after):
    if set(before) != set(after) or set(before.get("stats", {})) != set(after.get("stats", {})):
        raise AssertionError("FullBundle key additions or omissions")
    a = before["stats"].get("lastSyncedAt")
    b = after["stats"].get("lastSyncedAt")
    if not isinstance(a, str) or not isinstance(b, str) or a == b:
        raise AssertionError("No isolated volatile timestamp difference")
    # Audit only: mutates a parsed temporary object, never the source file.
    before["stats"]["lastSyncedAt"] = b
    if before != after:
        raise AssertionError("Unaccepted difference in financial or historical FullBundle value")
    return True


def quantile(values, percentile):
    values = sorted(values)
    pos = (len(values) - 1) * percentile
    low = int(pos)
    high = min(len(values) - 1, low + 1)
    return values[low] * (1 - (pos - low)) + values[high] * (pos - low)


def run(zip_path):
    raw_zip = Path(zip_path).read_bytes()
    if sha(raw_zip) != PIN:
        raise AssertionError("Pinned FullBundle evidence ZIP SHA mismatch")
    measurements = []
    with ZipFile(zip_path) as z:
        for size in SIZES:
            for pct in UNVERIFIED:
                prefix = f"{size}-{pct}"
                before_raw = z.read(prefix + "-before.json")
                after_raw = z.read(prefix + "-after.json")
                parity = json.loads(z.read(prefix + "-financial-parity.json"))
                if parity.get("accepted") is not True or parity.get("unexpectedDifferenceCount") != 0 or parity.get("permittedNondeterministicMetadataPointer") != ALLOWED_META:
                    raise AssertionError("Raw upstream parity acceptance does not match exact exception")
                before = json.loads(before_raw)
                after = json.loads(after_raw)
                exact_except_timestamp(before, after)
                ledger = after.get("ledger")
                if not isinstance(ledger, list) or len(ledger) != size:
                    raise AssertionError("Unexpected or lost ledger sample rows")
                inventory = after.get("inventory")
                if not isinstance(inventory, list):
                    raise AssertionError("Missing inventory")
                parts = pages_for(ledger)
                ledger_digest = verify_pages(ledger, parts)
                # Byte compression is a potential encoding size, NOT bridge performance.
                encoded = gzip.compress(after_raw, compresslevel=6, mtime=0)
                if gzip.decompress(encoded) != after_raw:
                    raise AssertionError("Gzip roundtrip not byte-identical")
                decode_ms = []
                for _ in range(5):
                    t = time.perf_counter_ns()
                    obj = json.loads(after_raw)
                    decode_ms.append((time.perf_counter_ns() - t) / 1e6)
                    if len(obj.get("ledger", [])) != size:
                        raise AssertionError("Decoded journal count mismatch")
                    del obj
                measurements.append({
                    "fixtureRecords": size, "unverifiedQuantityPercent": pct,
                    "payloadBytes": len(after_raw),
                    "payloadSha256": sha(after_raw),
                    "gzipBytesSyntheticOnly": len(encoded),
                    "gzipRatioSyntheticOnly": round(len(encoded) / len(after_raw), 6),
                    "ledgerCount": len(ledger), "inventoryCount": len(inventory),
                    "pageRowsFeasibilityOnly": PAGE_ROWS, "ledgerPageCount": len(parts),
                    "largestLedgerPageBytes": max(
                        len(json.dumps(p, ensure_ascii=False, separators=(",", ":")).encode()) for p in parts
                    ),
                    "ledgerReconstructedSha256": ledger_digest,
                    "fullBundleParityExceptTimestamp": "PASS",
                    "pythonJsonParseMedianMs": round(statistics.median(decode_ms), 4),
                    "pythonJsonParseP95Ms": round(quantile(decode_ms, 0.95), 4),
                    "decodeSampleCount": len(decode_ms),
                    "sqliteQueryCount": None,
                    "physicalAndroidFrameTiming": None,
                })
                del before, after, before_raw, after_raw, ledger, parts
                gc.collect()
    assert len(measurements) == 6
    return {
        "schemaVersion": 1,
        "scope": "Synthetic raw FullBundle host artifact; read-only payload feasibility, not deployed",
        "artifactRun": 48998977429, "artifactId": 16626844871,
        "artifactSha256": PIN,
        "sourceCandidate": "3cada0cbe29262b0018d0ef5f85c3eab0b2f52ef",
        "pythonVersion": platform.python_version(),
        "host": platform.system() + " " + platform.machine(),
        "processPeakRSSBytesPythonHostOnly": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024,
        "sampleDisclaimer": "Five Python JSON decode repetitions per case; not Node/Flutter serialization, bridge throughput or device Profile.",
        "nativeBridgeTransportChanged": False,
        "financialRecordNormalization": False,
        "gzipIsHypothetical": True,
        "pageFeasibilityOnly": True,
        "metrics": measurements,
        "perf001TechnicalResult": "PARTIAL",
        "physicalProfileAcceptance": "BLOCKED",
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--artifact", required=True)
    p.add_argument("--output", required=True)
    args = p.parse_args()
    result = run(args.artifact)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    for row in result["metrics"]:
        print("FIXTURE", row["fixtureRecords"], row["unverifiedQuantityPercent"],
              "BYTES", row["payloadBytes"], "GZIP_SAMPLE_ONLY", row["gzipBytesSyntheticOnly"],
              "ROWS", row["ledgerCount"], "PAGES", row["ledgerPageCount"])
    print("DATASETS=6; FULLBUNDLE_PARITY_EXCEPT_TIMESTAMP=PASS; BRIDGE_NOT_CHANGED")


if __name__ == "__main__":
    main()
