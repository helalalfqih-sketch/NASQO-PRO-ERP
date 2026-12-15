"""Re-use the reviewed #69 ingress oracles; replace only device launch and bind test assets."""
from pathlib import Path
import re
import subprocess
import sys

HARNESS = "5a8759390cf4986c922e58c6f95d72c5292eb94b"


def load(file, expected):
    ref = f"{HARNESS}:qa/acc001-installed/{file}"
    assert subprocess.check_output(["git", "rev-parse", ref], text=True).strip() == expected
    return subprocess.check_output(["git", "show", ref], text=True)


def render(batch):
    src = load("verify_android_rejections.ts", "3105aafd69aeeed1e78d509dcebc2d5201980daf")
    if batch != "core":
        checksum = {"v76": "a4998950c8cfb6e8f4ab0e88660dcf14d78675c4",
                    "v77": "f65bdf670b5a4da068adf3a3841b2813c974acf8"}[batch]
        extra = load(batch + "-extra-ingress.inc.txt", checksum)
        start = "  const baseline=projection(positive);"
        end = "\n} catch(error) {\n  fs.writeFileSync(out+'/failure.txt'"
        assert src.count(start) == src.count(end) == 1
        src = src.split(start)[0] + extra + end + src.split(end)[1]
    command = "execFileSync('python3',['qa/audit06-five/device_start.py'],{stdio:'inherit',timeout:240000});"
    src, count = re.subn(r"adb\('shell','am','start','-W','-n',[^\n]*?\);", command, src)
    assert count == 3
    # An Android WebView connection or a CDP command can stall outside of the
    # normal page timeout. Keep a phase trace and fail before the job timeout.
    src = src.replace("async function connect() {", """
function phase(label:string) {
  console.log('AUDIT-06',label);
  fs.appendFileSync(out+'/phases.log',new Date().toISOString()+' '+label+'\\n');
}
async function connect() {
  phase('device discovery');
  const guard=setTimeout(()=>{
    phase('WebView attach deadline exceeded');
    diagnostics();
    process.exit(1);
  },100000);
""")
    src = src.replace("const view=await", "phase('find WebView'); const view=await")
    src = src.replace("const page=await view.page();", "phase('attach page'); const page=await view.page(); phase('wait for offline origin');")
    src = src.replace("diagnostics();await device.close();", "phase('connection error: '+String(error).split('\\n')[0].slice(0,150));diagnostics();await device.close();")
    # Keep the actual offline origin, bridge, Android platform view and native
    # persistence. Feed only the manifest-verified Hybrid resources from this SHA.
    hook = "    return {browser:{close:()=>device.close()},page};"
    assert src.count(hook) == 1
    src = src.replace(hook, Path("qa/audit06-five/assets.inc").read_text() +
                      "\n    phase('candidate WebView verified'); clearTimeout(guard);\n" + hook)
    Path(".audit06-device.ts").write_text(src)


if __name__ == "__main__":
    render(sys.argv[1])
