"""POSIX shell contract tests; fake adb/npx only, not Android acceptance."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().with_name('run-installed.sh')

class ShellContract(unittest.TestCase):
    def invoke(self, *, install=0, metadata=0, test=0, diagnostic=0):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            adb = root / 'adb'
            adb.write_text('''#!/bin/sh
case "$1 $2" in
  'install '*) exit "$INSTALL_RC" ;;
  'shell getprop'|'shell dumpsys')
    if [ "$2" = getprop ] || [ "${3:-}" = package ]; then exit "$META_RC"; fi
    exit "$DIAG_RC" ;;
  *) exit "$DIAG_RC" ;;
esac
''')
            npx = root / 'npx'
            npx.write_text('''#!/bin/sh
[ "$*" = 'tsx scripts/verify-android-home.ts' ] || exit 99
printf 'invoked\\n' > called
printf 'controlled test result %s\\n' "$TEST_RC"
exit "$TEST_RC"
''')
            adb.chmod(0o755)
            npx.chmod(0o755)
            env = dict(os.environ, PATH=f'{root}:{os.environ["PATH"]}',
                       INSTALL_RC=str(install), META_RC=str(metadata),
                       TEST_RC=str(test), DIAG_RC=str(diagnostic))
            result = subprocess.run(['/bin/sh', str(SCRIPT)], cwd=root, env=env,
                                    capture_output=True, text=True, timeout=10)
            out = root / 'home-android-evidence'
            return (result.returncode, (out/'exit.txt').read_text().strip(),
                    (out/'phase.txt').read_text().strip(), (root/'called').exists())

    def test_original_runner_split_shell_reproduces_illegal_exit(self):
        subprocess.run(['/bin/sh', '-c', 'install_rc=$?'], check=True)
        env = dict(os.environ)
        env.pop('install_rc', None)
        p = subprocess.run(['/bin/sh','-c','if [ "$install_rc" != 0 ]; then exit "$install_rc"; fi'],
                           env=env, capture_output=True, text=True)
        self.assertEqual(p.returncode, 2)
        self.assertIn('Illegal number', p.stderr)

    def test_success_runs_actual_acceptance_command(self):
        self.assertEqual(self.invoke(), (0, '0', 'complete', True))

    def test_install_failure_never_runs_acceptance(self):
        self.assertEqual(self.invoke(install=23), (23, '23', 'install', False))

    def test_metadata_failure_never_runs_acceptance(self):
        self.assertEqual(self.invoke(metadata=19), (19, '19', 'device_metadata', False))

    def test_acceptance_failure_propagated(self):
        self.assertEqual(self.invoke(test=7), (7, '7', 'home_acceptance', True))

    def test_diagnostic_failure_does_not_mask_assertion_failure(self):
        self.assertEqual(self.invoke(test=41, diagnostic=17), (41, '41', 'home_acceptance', True))

    def test_optional_diagnostics_do_not_invent_failure(self):
        self.assertEqual(self.invoke(diagnostic=17), (0, '0', 'complete', True))

if __name__ == '__main__':
    unittest.main()
