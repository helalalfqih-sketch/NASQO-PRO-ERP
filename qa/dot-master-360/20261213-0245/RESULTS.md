# Web packaging and mock release verification
Scope: exactly tested tree of PR #59 563323305912e25ceb3224af4475343d0edf52c2, confirmed against local staged tree 1b5bb9c846226ff9bd72e04a8c86bffb1d4b6817. Node 24.24.0 and Python hosted runner, synthetic metadata and fixtures only.
- npm run build and npm run test:sites PASS; Sites unit checks 4/4. Local build only; no deploy. Vite warned about unseparated XLSX/jsPDF imports and a large main JS output (~1.78 MB minified, ~530 KB gzip); not a p95 or Android timing.
- python3 -m unittest discover -s tests -p test_release_gates.py -v: 24/24.
- python3 -m unittest discover -s tests -p test_android_upgrade_scenarios.py -v: 6/6.
- Actual release signature, Play Console, exact AAB/16 KB device, 5 real upgrades, full independent acceptance: not tested. These unit controls are not substitute evidence. No device, no signing, no production effects.