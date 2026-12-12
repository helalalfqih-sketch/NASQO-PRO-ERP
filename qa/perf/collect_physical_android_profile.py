#!/usr/bin/env python3
"""Run consent-gated, nondestructive Profile measurements on an isolated Android.

Requirements: ADB access, approved source/APK SHA, freshly prepared synthetic
workspace, and authoritatively supplied scenario steps. Never runs on an
existing installation or reads records/backups. No pm clear/uninstall.
"""
import argparse
import hashlib
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

PACKAGE = "com.indexesstore.nasqo_pro_erp"
ACTIVITY = PACKAGE + "/.MainActivity"
TEST_SCENARIOS = ("cold_start","warm_start","first_usable_screen",
                  "large_workspace_10000","large_workspace_50000",
                  "large_workspace_100000","inventory_navigation",
                  "invoice_operations")

def command(argv, timeout=60, check=True):
    run = subprocess.run(argv,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                         text=True,timeout=timeout)
    if check and run.returncode != 0:
        raise RuntimeError("COMMAND_FAILED_"+argv[0]+"_"+str(run.returncode))
    return run.stdout

def hash_file(path):
    h=hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda:file.read(1024*1024),b""):
            h.update(block)
    return h.hexdigest()

def adb(serial,*argv,timeout=60):
    return command(["adb","-s",serial,*argv],timeout)

def profile_apk_identity(apk,manifest):
    if manifest.get("sourceSha") is None or not re.fullmatch(r"[0-9a-f]{40}",manifest["sourceSha"]):
        raise ValueError("APPROVED_SOURCE_SHA_REQUIRED")
    if manifest.get("profileMode") is not True or manifest.get("qaEntrypoint") != "lib/qa_perf_profile_main.dart":
        raise ValueError("UNVERIFIED_PROFILE_MODE")
    expected=manifest.get("profileApkSha256")
    if not isinstance(expected,str) or not re.fullmatch("[a-f0-9]{64}",expected):
        raise ValueError("PROFILE_BINARY_IDENTITY_MISSING")
    if hash_file(apk)!=expected:
        raise ValueError("PROFILE_BINARY_HASH_MISMATCH")
    badging=command(["aapt","dump","badging",str(apk)])
    if "name='"+PACKAGE+"'" not in badging:
        raise ValueError("APK_PACKAGE_IDENTITY_MISMATCH")
    return expected

def device_properties(serial):
    properties={
        "deviceModel":adb(serial,"shell","getprop","ro.product.model").strip(),
        "androidVersion":adb(serial,"shell","getprop","ro.build.version.release").strip(),
        "androidApi":adb(serial,"shell","getprop","ro.build.version.sdk").strip(),
        "hardware":adb(serial,"shell","getprop","ro.hardware").strip(),
        "emulatorFlag":adb(serial,"shell","getprop","ro.kernel.qemu").strip(),
    }
    if properties["emulatorFlag"]=="1" or re.search(r"ranchu|goldfish|emulator",properties["hardware"],re.I):
        raise ValueError("PHYSICAL_DEVICE_REQUIRED_NOT_EMULATOR")
    return properties

def installed_apk_path(serial):
    found=adb(serial,"shell","pm","path",PACKAGE)
    paths=[line.split("package:",1)[1].strip()
           for line in found.splitlines() if line.startswith("package:")]
    return next((p for p in paths if p.endswith("base.apk")),None)

def verify_installed_apk(serial,expected):
    target=installed_apk_path(serial)
    if not target: raise ValueError("PROFILE_APP_NOT_INSTALLED")
    with tempfile.TemporaryDirectory() as tmp:
        local=Path(tmp)/"installed.apk"
        adb(serial,"pull",target,str(local),timeout=100)
        if hash_file(local)!=expected:
            raise ValueError("INSTALLED_APK_DOES_NOT_MATCH_PROFILE_ARTIFACT")

def save_text(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(value,encoding="utf-8")

def sample_frame_logs(serial):
    # Only numeric instrumentation markers; never persist unfiltered logcat.
    log=adb(serial,"logcat","-d","-v","brief",timeout=40)
    return "\n".join(line for line in log.splitlines()
                     if "NASQO_QA_PROFILE_FRAME " in line)+"\n"

def activity_launch(serial,cold):
    if cold:
        adb(serial,"shell","am","force-stop",PACKAGE)
    else:
        adb(serial,"shell","input","keyevent","KEYCODE_HOME")
    return adb(serial,"shell","am","start","-W","-n",ACTIVITY,timeout=60)

def ready_marker_time_ms(serial,text):
    if not text: return None
    begin=time.monotonic()
    for _ in range(20):
        try:
            xml=adb(serial,"exec-out","uiautomator","dump","/dev/tty",timeout=10)
        except Exception:
            xml=""
        # Parsed in memory; never save UI hierarchy or customer text.
        if text in xml:
            return int((time.monotonic()-begin)*1000)
        time.sleep(.25)
    return None

def scenario_actions(serial,scenario):
    # Coordinates must come from a separately reviewed synthetic fixture plan,
    # never fabricated by this script or inferred from user records.
    for step in scenario.get("actions",[]):
        if step.get("type") != "tap" or not all(type(step.get(k)) is int for k in ("x","y")):
            raise ValueError("UNAPPROVED_SCENARIO_ACTION")
        if not (0<=step["x"]<1440 and 0<=step["y"]<3200):
            raise ValueError("SCENARIO_ACTION_OUT_OF_BOUNDS")
        adb(serial,"shell","input","tap",str(step["x"]),str(step["y"]))
        time.sleep(.3)

def measure(serial,dir_path,name,steps):
    out=dir_path/name
    out.mkdir(parents=True,exist_ok=True)
    adb(serial,"logcat","-c")
    start=activity_launch(serial,cold=name=="cold_start")
    save_text(out/"start.txt",start)
    t=ready_marker_time_ms(serial,steps.get("firstUsableText"))
    if t is not None: save_text(out/"first-usable-ms.txt",str(t)+"\n")
    adb(serial,"shell","dumpsys","gfxinfo",PACKAGE,"reset")
    scenario_actions(serial,steps)
    for i in range(5):
        time.sleep(1)
        save_text(out/("meminfo-"+str(i)+".txt"),
                  adb(serial,"shell","dumpsys","meminfo",PACKAGE,timeout=40))
    save_text(out/"gfxinfo-framestats.txt",
              adb(serial,"shell","dumpsys","gfxinfo",PACKAGE,"framestats"))
    save_text(out/"flutter-frames.log",sample_frame_logs(serial))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--device-serial",required=True)
    parser.add_argument("--profile-apk",required=True,type=Path)
    parser.add_argument("--manifest",required=True,type=Path)
    parser.add_argument("--synthetic-scenario-plan",required=True,type=Path)
    parser.add_argument("--out",required=True,type=Path)
    parser.add_argument("--approve-isolated-device",action="store_true")
    parser.add_argument("--allow-install-if-absent",action="store_true")
    args=parser.parse_args()
    if not args.approve_isolated_device:
        raise SystemExit("EXPLICIT_ISOLATED_TEST_DEVICE_AUTHORIZATION_REQUIRED")
    manifest=json.loads(args.manifest.read_text(encoding="utf-8"))
    plan=json.loads(args.synthetic_scenario_plan.read_text(encoding="utf-8"))
    if plan.get("syntheticFixtureVerified") is not True or not plan.get("fixtureSha256"):
        raise SystemExit("SYNTHETIC_FIXTURE_EVIDENCE_REQUIRED")
    if plan.get("approvedSourceSha")!=manifest.get("sourceSha") or \
       plan.get("ownerAuthorizedProfile") is not True:
        raise SystemExit("IMMUTABLE_CANDIDATE_APPROVAL_REQUIRED")
    sha=profile_apk_identity(args.profile_apk,manifest)
    props=device_properties(args.device_serial)
    existing=installed_apk_path(args.device_serial)
    if existing and not plan.get("knownSyntheticFreshInstallation"):
        raise SystemExit("EXISTING_NASQO_APP_PROTECTED_NO_INSTALL_OR_PROFILE")
    if not existing:
        if not args.allow_install_if_absent:
            raise SystemExit("PROFILE_APP_NOT_INSTALLED_NO_AUTOMATIC_INSTALL")
        adb(args.device_serial,"install",str(args.profile_apk),timeout=150)
    verify_installed_apk(args.device_serial,sha)
    # Do not run any scenario whose actual synthetic fixture was not verified.
    names=plan.get("approvedScenarios",{})
    if not isinstance(names,dict): raise SystemExit("MISSING_APPROVED_SCENARIO_PLAN")
    args.out.mkdir(parents=True,exist_ok=True)
    session={
        "sourceSha":manifest["sourceSha"],"profileApkSha256":sha,
        "profileMode":True,"deviceSerial":args.device_serial,
        "deviceModel":props["deviceModel"],"androidVersion":props["androidVersion"],
        "webViewVersion":adb(args.device_serial,"shell","dumpsys","webviewupdate").splitlines()[0:8],
        "physicalDevice":True,"authorizedSyntheticDevice":True,
        "fixtureVerified":True,"fixtureSha256":plan["fixtureSha256"],
        "approvedPerformanceTargets":plan.get("approvedPerformanceTargets",False),
        "refreshHz":plan.get("verifiedRefreshHz"),
        "privacy":"Synthetic records only; no UI hierarchy or raw logcat persisted",
    }
    # Raw metadata preserves provenance but not private settings.
    save_text(args.out/"session.json",json.dumps(session,indent=2,ensure_ascii=False)+"\n")
    for scenario in TEST_SCENARIOS:
        if scenario in names:
            measure(args.deviceSerial if False else args.device_serial,
                    args.out,scenario,names[scenario])
    from physical_profile_metrics import collect_result
    report=collect_result(args.out)
    save_text(args.out/"independent-not-closed.json",
              json.dumps(report,indent=2,ensure_ascii=False)+"\n")
    print(json.dumps({"status":"COLLECTED_NOT_AUTO_ACCEPTED",
                      "tested":list(names),"blockers":report["blockers"]},ensure_ascii=False))
if __name__=="__main__":
    main()
