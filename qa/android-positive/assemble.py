"""Reuse the unchanged app's offline bootstrap and generate the runner outside app source."""
import subprocess
from pathlib import Path

path = Path('scripts/verify-android-home.ts')
assert subprocess.check_output(['git', 'hash-object', path]).decode().strip() == '3a082d21396435081868295e14299fbf61d5f2bf'
marker = "  await command(page,'saveWorkspaceSettings',{workspaceId,updates:{userPreferences:{...initial.workspace.userPreferences,defaultWarehouseId:''}}});"
source = path.read_text()
assert source.count(marker) == 1
Path('scripts/qa-android-positive.ts').write_text(source.split(marker)[0] + marker + '\n' +
                                                 Path('qa/android-positive/device_tail.txt').read_text())
