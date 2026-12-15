"""Start a pinned development host, then restart the Flutter VM with this checkout.
Used only on a fresh Actions emulator. No APK is generated, changed or signed.
"""
import json
import os
import queue
import re
import subprocess as sp
import threading
import time
from pathlib import Path

PKG = "com.indexesstore.nasqo_pro_erp"


def adb(*args):
    return sp.check_output(["adb", *args], timeout=50, text=True).strip()


def main():
    serial = adb("get-serialno")
    assert os.environ["GITHUB_ACTIONS"] == "true" and serial.startswith("emulator-")
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1"
    sha = os.environ["GITHUB_SHA"]
    assert re.fullmatch("[a-f0-9]{40}", sha)
    print("Starting isolated Flutter host for", sha, flush=True)
    entry = Path("flutter_app/lib/audit06_probe.dart")
    marker = "NASQO_QA_DART_" + sha
    # Flutter attach can omit the generated Dart plugin registrant on full
    # restart. Use the same Android method-channel registration as a normal
    # build, without substituting a database or touching application code.
    entry.write_text("""import 'package:nasqo_pro_erp/main.dart' as product;
import 'package:flutter/foundation.dart';
import 'package:sqflite_android/sqflite_android.dart';
import 'package:sqflite/sqflite.dart' show getDatabasesPath;

Future<void> main() async {
  if (!kDebugMode) throw StateError('Debug emulator only');
  SqfliteAndroid.registerWith();
  product.main();
  final directory = await getDatabasesPath();
  if (!directory.endsWith('/com.indexesstore.nasqo_pro_erp/databases')) {
    throw StateError('Unexpected Android database directory');
  }
  debugPrint('""" + marker + """');
}
""")
    adb("shell", "am", "start", "-W", "-n", PKG + "/.MainActivity")
    pid = adb("shell", "pidof", PKG)
    assert pid.isdecimal()

    def log():
        return adb("logcat", "-d", "--pid=" + pid, "-s", "flutter:I")

    for _ in range(50):
        match = re.search(r"(?:Dart VM service|Observatory).*?(http://127.0.0.1:\d+/[^\s]*)", log())
        if match:
            break
        time.sleep(0.6)
    assert match, "Existing debug host has no Flutter VM service"
    assert marker not in log()
    print("Attaching Flutter to host pid", pid, flush=True)
    events = queue.Queue()
    process = sp.Popen(["flutter", "attach", "--machine", "-d", serial,
                        "--debug-url", match.group(1), "--target", "lib/audit06_probe.dart"],
                       cwd="flutter_app", stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.STDOUT, text=True)

    def read():
        for line in process.stdout:
            events.put(line)
        events.put(None)

    threading.Thread(target=read, daemon=True).start()

    def send(n, method, **options):
        payload = [dict(id=n, method=method, params=dict(appId=app_id, **options))]
        process.stdin.write(json.dumps(payload) + "\n")
        process.stdin.flush()

    app_id = None
    trace = []
    restarted = False
    try:
        deadline = time.monotonic() + 150
        while time.monotonic() < deadline:
            raw = events.get(timeout=150)
            assert raw, "Flutter attach exited prematurely"
            trace.append(re.sub(r"https?://[^\s\"']+", "[url]", raw.strip())[:400])
            if not raw.startswith("[{"):
                continue
            event = json.loads(raw)[0]
            if event.get("event") == "app.start":
                app_id = event["params"]["appId"]
            if event.get("event") == "app.started":
                assert app_id
                print("Restarting Flutter VM with checked out Dart source", flush=True)
                send(1, "app.restart", fullRestart=True, pause=False, reason="AUDIT-06 source validation")
            if event.get("id") == 1:
                assert event["result"]["code"] == 0
                restarted = True
                break
        assert restarted, "Missing Flutter fullRestart confirmation"
        for _ in range(25):
            if marker in log():
                break
            time.sleep(0.5)
        assert marker in log(), "The candidate entry point did not execute"
        send(2, "app.detach")
        process.wait(timeout=30)
        assert adb("shell", "pidof", PKG) == pid
        print("Candidate Dart debug restart verified", sha, "host pid", pid, flush=True)
        with open("device-evidence/starts.jsonl", "a") as f:
            f.write(json.dumps(dict(sha=sha, host=os.environ["APK_SOURCE"], pid=pid)) + "\n")
    except Exception:
        print("\n".join(line for line in trace[-25:] if "debugPort" not in line))
        raise
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)


if __name__ == "__main__":
    main()
