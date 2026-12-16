"""Verify current Dart on the identical pinned Android shell, without claiming a new UI."""
from pathlib import Path
import os
import subprocess

probe = '5831fc7bf66f7ee0c2637031db131528267d7755'
common = '6529d052a170b7f62ce4fb93fa828c285a6ac6d3'
target = os.environ['AUDIT06_TARGET']
assert subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip() == target


def extract(sha, path):
    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(subprocess.check_output(['git', 'show', f'{sha}:{path}']))


for name in ['device_start.py', 'run_device.sh', 'prepare_device.py']:
    extract(common, 'qa/audit06-five/' + name)
for name in ['prepare.py', 'host.inc']:
    extract(probe, 'qa/audit06-native/' + name)
for name in ['android-restore/picker.py', 'android-positive/positive_picker.py', 'android-positive/save_button.py']:
    extract('c11122fb4e907619b15f6b5328f31061dee49dc6', 'qa/' + name)
# The reused driver originates at a different immutable revision. Check
# its exact blobs there and the actual Dart revision against AUDIT06_TARGET.
generator = Path('qa/audit06-native/prepare.py')
check = "sha + ':' + str(origin / script)"
assert generator.read_text().count(check) == 1
generator.write_text(generator.read_text().replace(check, repr(common) + " + ':' + str(origin / script)"))
subprocess.run(['python3', str(generator)], check=True)
subprocess.run(['python3', 'qa/audit06-native/prepare_device.py', 'core'], check=True)
driver = Path('qa/audit06-native/run_device.sh').read_text()
Path('.install-host.sh').write_text(driver.split('for batch in v77 v76 core; do')[0])
source = Path('.audit06-device.ts').read_text()
end = "  assert.equal(initial.inventory.length,0);"
assert source.count(end) == 1
Path('.catalog-device.ts').write_text(source.split(end)[0] + end + '\n' +
                                      Path('qa/catalog-native/scenario.inc').read_text())
