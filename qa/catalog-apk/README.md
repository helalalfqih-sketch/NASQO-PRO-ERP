# Android catalog and restore validation

The unchanged application revision is `455f35602ba4b869d20e28cfd5f66a0120d90d54`. The isolated workflow `catalog-apk-preflight.yml` disables signing for both build types and retains only diagnostic files. It verifies the embedded offline assets against the actual build output, checks package coordinates and inspects the debug Dart kernel. Successful packaging cannot establish installed behavior or eligibility for a Play update.

## Installed test prerequisites

No job in this directory signs packages or dispatches release workflows. After authorization, the test runner requires an independently verified, debuggable x86_64 test artifact in `candidate/app-debug.apk`. Keep production credentials outside the debugging environment. Retain the source SHA, exact signed APK SHA-256, embedded offline manifest SHA-256 and approved test certificate SHA-256 from the same build.

On a clean GitHub Actions checkout at the application revision, fetch full history, extract only this QA directory from the evidence commit and install the pinned dependencies (Node 24, npm ci, Python with Pillow 11.3.0 and Android SDK build tools). Set `APK_SOURCE` and `AUDIT06_TARGET` to the application revision, `APK_SHA`, `MANIFEST_SHA`, `TEST_CERT_SHA256` to the trusted lowercase digests, and `API` to the exact emulator version. Run `python3 qa/catalog-apk/prepare.py`, then `bash qa/catalog-apk/run.sh` once per fresh Google APIs x86_64 emulator (30 and 36). Only use synthetic records.

The driver opens the real first-run wizard and catalog editor, verifies a read-only average cost, saves a purchase suggestion and selling price, posts through the installed native bridge and reads the actual dashboard. It compares a changed destination and its protective backup against the original SQLite database after restore and restart. Three distinct process IDs must load the same verified offline entry. The driver neither attaches an alternate Dart runtime nor replaces WebView resources. It fails on an existing installation. Do not retain raw databases or unrestricted logs as public artifacts.
