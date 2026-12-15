"""Materialize the separate native-only runner without changing the candidate's acceptance job."""
from pathlib import Path
from hashlib import sha256
import os
import subprocess

origin = Path('qa/audit06-five')
folder = Path('qa/audit06-native')
sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
assert sha == os.environ['AUDIT06_TARGET']
for script in ('prepare_device.py', 'device_start.py', 'run_device.sh'):
    source = (origin / script).read_text()
    assert source == subprocess.check_output(['git', 'show', sha + ':' + str(origin / script)], text=True)
    # The workflow commit identifies this harness; use the actual checkout
    # for the VM marker. The financial checks and SQLite comparisons in #69
    # are pinned by the same blob IDs and rendered unchanged.
    text = source.replace(str(origin) + '/', str(folder) + '/')
    text = text.replace('os.environ["GITHUB_SHA"]', 'os.environ["AUDIT06_TARGET"]')
    text = text.replace('assets.inc', 'host.inc')
    text = text.replace('candidate WebView verified', 'previous UI with native candidate ready')
    if script == 'run_device.sh':
        text = text.replace('git rev-parse HEAD >device-evidence/candidate.sha', '''test "$(git rev-parse HEAD)" = "$AUDIT06_TARGET"
git rev-parse HEAD >device-evidence/candidate.sha
echo "$GITHUB_SHA" >device-evidence/harness.sha
git diff --exit-code "$AUDIT06_TARGET" -- flutter_app/lib flutter_app/android src server''')
    if script.endswith('.py'):
        compile(text, script, 'exec')
    (folder / script).write_text(text)
    print(script, sha256(text.encode()).hexdigest())
