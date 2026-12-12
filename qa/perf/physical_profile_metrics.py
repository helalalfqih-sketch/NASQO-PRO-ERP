#!/usr/bin/env python3
"""Read-only interpretation of physical Android/Flutter Profile measurements.

Never convert missing samples, missing approved thresholds, emulator data,
or host-only benchmarks into PERF-001 acceptance.
"""
import argparse
import json
import math
import re
from pathlib import Path

FRAME_PREFIX = "NASQO_QA_PROFILE_FRAME "
REQUIRED_SCENARIOS = (
    "cold_start", "warm_start", "first_usable_screen",
    "large_workspace_10000", "large_workspace_50000",
    "large_workspace_100000", "inventory_navigation",
    "invoice_operations",
)

def percentile(values, fraction):
    if not values:
        return None
    ordered = sorted(values)
    return ordered[min(len(ordered)-1, max(0, math.ceil(fraction*len(ordered))-1))]

def parse_frame_timings(log):
    frames = []
    for line in log.splitlines():
        if FRAME_PREFIX not in line:
            continue
        try:
            sample = json.loads(line.split(FRAME_PREFIX, 1)[1].strip())
        except (ValueError, TypeError):
            continue
        required = ("sequence", "buildUs", "rasterUs", "totalUs", "vsyncOverheadUs")
        if not all(type(sample.get(k)) is int and sample[k] >= 0 for k in required):
            continue
        if sample["totalUs"] < max(sample["buildUs"], sample["rasterUs"]):
            continue
        frames.append({k:sample[k] for k in required})
    return frames

def frame_summary(frames, refresh_hz):
    if not frames or not isinstance(refresh_hz,(int,float)) or refresh_hz <= 0:
        return {"status":"NOT_MEASURED","samples":len(frames)}
    budget = 1000.0 / refresh_hz
    total = [f["totalUs"]/1000 for f in frames]
    build = [f["buildUs"]/1000 for f in frames]
    raster = [f["rasterUs"]/1000 for f in frames]
    return {
        "status":"MEASURED" if len(frames)>=30 else "INSUFFICIENT_SAMPLES",
        "samples":len(frames),"refreshHz":refresh_hz,"budgetMs":round(budget,3),
        "totalMedianMs":percentile(total,.5),"totalP95Ms":percentile(total,.95),
        "buildP95Ms":percentile(build,.95),"rasterP95Ms":percentile(raster,.95),
        "overBudgetFrames":sum(t>budget for t in total),
        "jankPercent":round(100*sum(t>budget for t in total)/len(total),3),
        "limitations":["Flutter FrameTiming includes instrumentation overhead",
                       "Android WebView/PlatformView frames require separate gfxinfo/Perfetto analysis"],
    }

def parse_am_start_wait(log):
    match = re.search(r"(?m)^\s*TotalTime:\s*(\d+)\s*$", log)
    return int(match.group(1)) if match else None

def parse_total_pss_kib(log):
    match = re.search(r"(?m)^\s*TOTAL PSS:\s*(\d+)\b", log)
    if match: return int(match.group(1))
    for line in log.splitlines():
        if re.match(r"^\s*TOTAL\s+\d+",line):
            words=line.split()
            if len(words)>=2 and words[1].isdigit():
                return int(words[1])
    return None

def collect_result(directory):
    meta_path = directory/"session.json"
    if not meta_path.is_file():
        return {"decision":"NOT_ACCEPTED","blockers":["SESSION_IDENTITY_MISSING"],
                "scenarios":{s:"NOT_MEASURED" for s in REQUIRED_SCENARIOS}}
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    required_keys = ("sourceSha","profileApkSha256","deviceSerial",
                     "deviceModel","androidVersion","webViewVersion",
                     "physicalDevice","authorizedSyntheticDevice",
                     "fixtureVerified","approvedPerformanceTargets")
    blockers = []
    for k in required_keys:
        if not meta.get(k): blockers.append("MISSING_"+k)
    if meta.get("physicalDevice") is not True: blockers.append("REAL_DEVICE_NOT_PROVEN")
    if meta.get("authorizedSyntheticDevice") is not True: blockers.append("DEVICE_AUTHORIZATION_MISSING")
    if meta.get("fixtureVerified") is not True: blockers.append("SYNTHETIC_FIXTURE_NOT_VERIFIED")
    if meta.get("approvedPerformanceTargets") is not True: blockers.append("PERF_TARGETS_NOT_APPROVED")
    scenarios={}
    for s in REQUIRED_SCENARIOS:
        scenario_dir=directory/s
        if not scenario_dir.is_dir():
            scenarios[s]={"status":"NOT_MEASURED"}
            blockers.append("SCENARIO_NOT_MEASURED_"+s)
            continue
        record={"status":"RECORDED"}
        cold_file=scenario_dir/"start.txt"
        if cold_file.is_file():
            record["amTotalTimeMs"]=parse_am_start_wait(cold_file.read_text(encoding="utf-8"))
        pss=[]
        for path in sorted(scenario_dir.glob("meminfo-*.txt")):
            val=parse_total_pss_kib(path.read_text(encoding="utf-8"))
            if val is not None: pss.append(val)
        record["peakObservedPssKiB"]=max(pss) if pss else None
        frame_path=scenario_dir/"flutter-frames.log"
        frames=parse_frame_timings(frame_path.read_text(encoding="utf-8")) if frame_path.is_file() else []
        record["frames"]=frame_summary(frames,meta.get("refreshHz"))
        record["fixtureLabel"]=s
        ready_file=scenario_dir/"first-usable-ms.txt"
        record["firstUsableMs"]=(int(ready_file.read_text(encoding="utf-8").strip())
                                if ready_file.is_file() else None)
        if s=="first_usable_screen" and record["firstUsableMs"] is None:
            blockers.append("FIRST_USABLE_SCREEN_NOT_OBSERVED")
        if s in ("cold_start","warm_start") and record.get("amTotalTimeMs") is None:
            blockers.append("ANDROID_ACTIVITY_START_TIME_MISSING_"+s)
        record["rawGfxinfoPresent"]=(scenario_dir/"gfxinfo-framestats.txt").is_file()
        if not record["frames"].get("status")=="MEASURED":
            blockers.append("FRAMES_MISSING_OR_INSUFFICIENT_"+s)
        if not record["rawGfxinfoPresent"]:
            blockers.append("ANDROID_GFXINFO_MISSING_"+s)
        if record["peakObservedPssKiB"] is None:
            blockers.append("PEAK_PSS_MISSING_"+s)
        scenarios[s]=record
    # The source reviewer must independently compare candidate and original
    # on the same physical device and approve actual quantified thresholds.
    blockers.append("INDEPENDENT_BASELINE_AND_FINAL_REVIEW_REQUIRED")
    return {
        "decision":"NOT_ACCEPTED","candidateSourceSha":meta.get("sourceSha"),
        "physicalDeviceIdentity":{k:meta.get(k) for k in
           ("deviceModel","androidVersion","webViewVersion","physicalDevice")},
        "scenarios":scenarios,"blockers":sorted(set(blockers)),
        "financialEquivalence":"VERIFY_SEPARATELY_ON_EXACT_CANDIDATE",
        "registryAuthorization":"NOT_GRANTED_AUTOMATICALLY",
    }

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--input",required=True,type=Path)
    parser.add_argument("--output",required=True,type=Path)
    args=parser.parse_args()
    report=collect_result(args.input)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    print(json.dumps({"decision":report["decision"],
                      "blockers":report["blockers"]},ensure_ascii=False))
if __name__=="__main__":
    main()
