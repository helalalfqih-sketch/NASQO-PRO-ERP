"""Inspect a disposable, unsigned Android test package without installing it."""
from pathlib import Path
import hashlib
import json
import re
import sys
import zipfile

apk = Path(sys.argv[1])
metadata = Path(sys.argv[2]).read_text()
assert re.search(r"^package: name='com\.indexesstore\.nasqo_pro_erp' versionCode='1304' versionName='1\.0\.304-qa'", metadata, re.M)
for line in ["sdkVersion:'24'", "targetSdkVersion:'36'", "application-debuggable"]:
    assert line in metadata.splitlines(), line
blob = apk.read_bytes()
print('Unsigned emulator package', apk.stat().st_size, hashlib.sha256(blob).hexdigest())
with zipfile.ZipFile(apk) as z:
    assert z.testzip() is None
    assert len(set(z.namelist())) == len(z.namelist())
    assert not any(p.upper().startswith('META-INF/') and p.upper().endswith(('.RSA','.DSA','.EC','.SF')) for p in z.namelist())
    assert blob[z.start_dir-16:z.start_dir] != b'APK Sig Block 42'
    root = 'assets/flutter_assets/'
    web = root + 'assets/web/'
    source = Path('../dist/hybrid/hybrid-manifest.json').read_bytes()
    assert z.read(web + 'hybrid-manifest.json') == source
    manifest = json.loads(source)
    assert manifest['offlineReady'] and manifest['mockHostStripped']
    paths = set()
    for item in manifest['files']:
        path = item['path'].lstrip('/')
        assert path not in paths
        paths.add(path)
        assert hashlib.sha256(z.read(web + path)).hexdigest() == item['sha256'], path
    assert 'index.html' in paths and any(p.endswith('.js') for p in paths)
    print('Verified packaged React assets:', len(paths), 'manifest SHA256:', hashlib.sha256(source).hexdigest())
    kernel = z.read(root + 'kernel_blob.bin')
    for marker in [b'localCatalogPurchasePrice', b'defaultPurchasePrice', b'local_backup_restore.dart']:
        assert marker in kernel, marker
    assert z.getinfo('lib/x86_64/libflutter.so').file_size > 0
    print('Verified x86_64 Flutter runtime and Dart kernel markers, SHA256:', hashlib.sha256(kernel).hexdigest())
