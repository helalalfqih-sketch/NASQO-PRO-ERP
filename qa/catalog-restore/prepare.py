"""Compose the pinned emulator driver, real document picker and a focused scenario."""
from pathlib import Path
import subprocess

DRIVER = '6529d052a170b7f62ce4fb93fa828c285a6ac6d3'
PICKER = 'c11122fb4e907619b15f6b5328f31061dee49dc6'


def extract(sha, path):
    contents = subprocess.check_output(['git', 'show', f'{sha}:{path}'])
    dest = Path(path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(contents)


for file in ['device_start.py', 'prepare_device.py', 'assets.inc', 'run_device.sh']:
    extract(DRIVER, 'qa/audit06-five/' + file)
for file in ['android-restore/picker.py', 'android-positive/positive_picker.py', 'android-positive/save_button.py']:
    extract(PICKER, 'qa/' + file)
subprocess.run(['python3', 'qa/audit06-five/prepare_device.py', 'core'], check=True)
# Bind the existing emulator guard, WebView setup, SQLite capture and first-run
# wizard without running the unrelated rejection matrix or clearing app data.
driver = Path('qa/audit06-five/run_device.sh').read_text()
assert driver.count('for batch in v77 v76 core; do') == 1
Path('.install-host.sh').write_text(driver.split('for batch in v77 v76 core; do')[0])
source = Path('.audit06-device.ts').read_text()
end = "  assert.equal(initial.inventory.length,0);"
assert source.count(end) == 1
Path('.catalog-device.ts').write_text(source.split(end)[0] + end + '\n' +
                                      Path('qa/catalog-restore/scenario.inc').read_text())
