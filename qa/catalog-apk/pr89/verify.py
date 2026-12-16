"""Bind the PR artifact to the exact build and a second offline React compilation."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile
from scripts.release_gates import extract_cert_sha256

env = os.environ
apk = Path('candidate/app-debug.apk')
def digest(data):
    return hashlib.sha256(data).hexdigest()

target = 'a19380205d3bbff7256281c61f81f0f9b9bb46e3'
assert env['AUDIT06_TARGET'] == env['APK_SOURCE'] == target
assert subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip() == target
assert digest(apk.read_bytes()) == env['APK_SHA']
tools = Path(sys.argv[1])
report = subprocess.check_output([tools/'apksigner','verify','--print-certs',apk],text=True)
signer = extract_cert_sha256(report)
assert 'CN=Android Debug' in report
assert signer != '649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197'
with zipfile.ZipFile(apk) as z:
    assert z.testzip() is None
    assert len(z.namelist()) == len(set(z.namelist()))
    assert z.getinfo('assets/flutter_assets/kernel_blob.bin').file_size > 0
    assert z.getinfo('lib/x86_64/libflutter.so').file_size > 0
    web = 'assets/flutter_assets/assets/web/'
    packed = z.read(web+'hybrid-manifest.json')
    manifest = json.loads(packed)
    compiled = json.loads(Path('dist/hybrid/hybrid-manifest.json').read_bytes())
    # Two independent builds have different wall clock times.
    for m in [manifest,compiled]:
        assert m.pop('builtAtIso') and m['offlineReady'] and m['mockHostStripped']
        assert len(m['files']) == m['totalFiles'] == 70
    assert manifest == compiled
    for f in manifest['files']:
        assert digest(z.read(web+f['path'])) == f['sha256'], f['path']
print('Verified PR #89 APK bytes, test certificate and 70 offline files')
with open(env['GITHUB_ENV'],'a') as out:
    out.write(f'MANIFEST_SHA={digest(packed)}\nTEST_CERT_SHA256={signer}\n')
