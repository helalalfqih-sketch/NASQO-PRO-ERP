#!/usr/bin/env python3
"""Independent, fail-closed PERF-001 reviewer. No device or production writes."""
import argparse
import hashlib
import json
from pathlib import Path

SOURCE_SHA="67d319cdc4c141481c5bb68f0cb2f0470f0a690c"
QA_HEAD="49cab174050468cb594da7527a8af1218d6fe067"
PROFILE_SHA="111e7158af4213d6b3cb4a7e4e838e6416c30c58ab113c20b29a8822d8ab9b73"
PROFILE_BYTES=36923806
PACKAGE="com.indexesstore.nasqo_pro_erp"
REQUIRED=("cold_start","warm_start","first_usable_screen",
          "large_workspace_10000","large_workspace_50000","large_workspace_100000",
          "inventory_navigation","invoice_operations")

def digest(path):
    h=hashlib.sha256()
    with Path(path).open("rb") as f:
        for part in iter(lambda:f.read(1<<20),b""):h.update(part)
    return h.hexdigest()

def assert_manifest(evidence):
    rows=(evidence/"QA-SHA256SUMS").read_text().splitlines()
    assert len(rows)==22,"INCOMPLETE_EVIDENCE_SET"
    seen=set()
    for row in rows:
        expected,name=row.split(maxsplit=1)
        path=evidence/Path(name).name
        assert path.is_file() and digest(path)==expected,"EVIDENCE_SHA256_MISMATCH_"+path.name
        assert path.name not in seen,"DUPLICATE_FILENAME"
        seen.add(path.name)
    return len(seen)

def bench(evidence,size,mode):
    path=evidence/(mode+"-"+str(size)+".json")
    for line in reversed(path.read_text().splitlines()):
        try: d=json.loads(line)
        except ValueError: continue
        if isinstance(d,dict) and d.get("mode")==mode:
            assert d["rows"]==size and d["result"]=="PASS"
            assert d["source"]=="synthetic_dart_host_only"
            return d
    raise AssertionError("MISSING_HOST_SAMPLE")

def inspect(evidence,apk,access):
    assert evidence.is_dir() and apk.is_file(),"PROFILE_OR_EVIDENCE_MISSING"
    ident=json.loads((evidence/"profile-build-identity.json").read_text())
    assert ident["sourceSha"]==SOURCE_SHA and ident["qaHead"]==QA_HEAD,"SOURCE_IDENTITY_DRIFT"
    assert ident["profileMode"] is True and ident["qaEntrypoint"]=="lib/qa_perf_profile_main.dart"
    assert ident["profileApkSha256"]==PROFILE_SHA and ident["profileApkBytes"]==PROFILE_BYTES
    assert ident["approvedSourceSha"] is False and ident["actualPhysicalDeviceMeasured"] is False
    assert ident["signedOff"] is False and ident["packageName"]==PACKAGE
    assert apk.stat().st_size==PROFILE_BYTES and digest(apk)==PROFILE_SHA,"APK_SHA256_MISMATCH"
    assert (evidence/"product-source.sha").read_text().strip()==SOURCE_SHA
    assert "name='"+PACKAGE+"'" in (evidence/"profile-package.txt").read_text()
    count=assert_manifest(evidence)
    samples=[]
    for size in (10000,50000,100000):
        old=bench(evidence,size,"legacy")
        new=bench(evidence,size,"bounded")
        assert old["sha256"]==new["sha256"] and old["snapshotBytes"]==new["snapshotBytes"],"JSON_PARITY_FAILED"
        assert new["writerPeakBytes"]<=65536 and new["retainedFullEncodedHeapBytes"]==0
        before=old["peakVmHwmKiB"]
        after=new["peakVmHwmKiB"]
        assert before>0 and after>0 and old["elapsedMs"]>0
        samples.append({"records":size,"serializedBytes":old["snapshotBytes"],
                        "exactJsonSha256Equal":True,
                        "oldLinuxVmHwmKiB":before,"newLinuxVmHwmKiB":after,
                        "rssReductionPercent":round(100*(before-after)/before,2),
                        "oldSerializationMs":old["elapsedMs"],"newSerializationMs":new["elapsedMs"],
                        "serializationIncreasePercent":round(100*(new["elapsedMs"]-old["elapsedMs"])/old["elapsedMs"],2),
                        "stagingWriterMaxBytes":new["writerPeakBytes"]})
    blockers=[
        "APPROVED_IMMUTABLE_OPTIMIZED_SOURCE_SHA_MISSING",
        "OWNER_APPROVED_PERFORMANCE_THRESHOLDS_MISSING",
        "ACTUAL_PHYSICAL_PROFILE_NOT_EXECUTED",
        "REQUIRED_10K_50K_100K_ANDROID_SCENARIOS_NOT_MEASURED",
        "NATIVE_SQLITE_READ_SNAPSHOT_MAP_STILL_MATERIALIZED",
        "INCREMENTAL_PAGINATION_NOT_VERIFIED",
        "REGISTRY_OWNER_SIGNOFF_MISSING",
    ]
    if access.get("stagedProfileApk") is not True:blockers.append("PROFILE_APK_NOT_STAGED_ON_PHYSICAL_DEVICE_SERVICE")
    if access.get("buildInstanceAvailable") is not True:blockers.append("MOBILE_NEXT_BUILD_INSTANCE_ACCESS_DENIED")
    if access.get("verifiedIsolatedSyntheticDeviceSession") is not True:blockers.append("NO_AUTHORIZED_RUNNING_PHYSICAL_SESSION")
    assert access["deviceAllocated"] is False
    return {
      "schemaVersion":1,"project":"NASQO-PRO-ERP","identifier":"PERF-001",
      "decision":"NOT_ACCEPTED","productionDecision":"NO-GO",
      "sourceAppSha":SOURCE_SHA,"currentPr33BranchHasQAOnlyFollowup":True,
      "sourceApprovedByOwner":False,"profileModeBuildValidated":True,
      "profileApkSha256":PROFILE_SHA,"profileApkBytes":PROFILE_BYTES,
      "profileArtifactRun":49015848911,"profileDartTestsPass":26,"parserTestsPass":8,
      "verifiedRawEvidenceFiles":count,
      "hostBenchmarks":{"type":"Linux Dart VmHWM; NOT physical device",
                        "exactJsonSha256SameAtAllSizes":True,"samples":samples},
      "deviceAccess":access,"physicalProfile":"NOT_EXECUTED",
      "physicalSamples":0,"scenarios":{k:"NOT_MEASURED" for k in REQUIRED},
      "peakPssBytes":None,"frameP95Ms":None,"rasterP95Ms":None,
      "jankPercent":None,"coldStartMs":None,"warmStartMs":None,
      "blockers":sorted(set(blockers)),"permanentClosed":False,
      "independentAcceptance":"NOT_GRANTED",
      "noPhysicalDeviceDataAccess":True,"releaseSigning":False}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--evidence",type=Path,required=True)
    p.add_argument("--apk",type=Path,required=True)
    p.add_argument("--device-status",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    a=p.parse_args()
    value=inspect(a.evidence,a.apk,json.loads(a.device_status.read_text()))
    a.out.parent.mkdir(parents=True,exist_ok=True)
    a.out.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps({"decision":value["decision"],"hostCases":len(value["hostBenchmarks"]["samples"]),
                      "rawEvidenceFiles":value["verifiedRawEvidenceFiles"],"physicalSamples":0,
                      "blockers":value["blockers"]},ensure_ascii=False))
if __name__=="__main__":main()
