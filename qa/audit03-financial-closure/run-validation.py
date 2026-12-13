"""Synthetic source-bound verification. Experimental integration is never committed."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
QA = ROOT / 'qa/audit03-financial-closure'
parser = argparse.ArgumentParser()
parser.add_argument('mode', choices=['owned', 'staged', 'optional'])
args = parser.parse_args()
OUT = ROOT / 'audit03-evidence' / args.mode
OUT.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, NODE_ENV='test')
env.pop('NASQO_SQLITE_PATH', None)
results = []
BROAD = ['financial-input.test.mjs', 'money-math-boundaries.test.mjs',
 'historical-return-evidence.test.mjs', 'inv-001-exact-valuation.test.ts',
 'journal-001-integrity-matrix.test.ts', 'settlement-boundaries.test.mjs',
 'inventory-reconciliation.test.mjs', 'legacy-fiscal-rollback.test.mjs',
 'fiscal-restore-boundaries.test.mjs', 'web-catalog-purchase-default.test.mjs',
 'unified-sqlite.test.ts']
DEEP = ['erp-input.test.ts','erp-posting-boundaries.test.ts',
 'erp-stock-sale-journal.test.ts','accounting-audit-25.test.ts',
 'balance-sheet-inventory-currency.test.ts','invoice-catalog-currency.test.mjs',
 'invoice-manual-unit-price.test.mjs']
OWNED = ['audit03-historical-evidence.test.mjs','audit03-historical-report-projection.test.mjs','audit03-unavailable-estimate.test.mjs',
 'audit03-financial-oracle.test.mjs','audit03-raw-backup-precision.test.mjs',
 'inventory-last-purchase-cutoff.test.mjs',
 'balance-sheet-inventory-estimate.test.mjs']

def command(name, argv):
    print(f'RUN {name}: {argv}', flush=True)
    with (OUT / f'{name}.log').open('w') as output:
        completed = subprocess.run(argv, cwd=ROOT, env=env, stdout=output, stderr=subprocess.STDOUT)
    results.append({'name':name, 'command':argv, 'exit':completed.returncode})
    print((OUT / f'{name}.log').read_text()[-3500:], flush=True)
    return completed.returncode

def tests(name, names):
    return command(name, ['node','--experimental-strip-types','--test','--test-reporter=tap',
                         *['tests/'+n for n in names]])

def tests_tsx(name, names):
    # Existing ESM TypeScript suites intentionally use extensionless imports.
    # The repository's pinned tsx resolver is required; Node strip-types alone
    # cannot resolve ../src/accounting and would fail before any assertion.
    return command(name, ['node_modules/.bin/tsx','--test',*['tests/'+n for n in names]])

source = subprocess.check_output(['git','rev-parse','HEAD'], cwd=ROOT).decode().strip()
(OUT / 'source.sha').write_text(source+'\n')
lock = json.loads((QA / 'integration-source-lock.json').read_text())
shared = ROOT / lock['sourcePath']
original = shared.read_bytes()
assert hashlib.sha256(original).hexdigest() == lock['sourceSha256']
assert hashlib.sha256((QA/'SQLITE-REPORT-INTEGRATION.patch').read_bytes()).hexdigest() == lock['patchSha256']
try:
    if args.mode == 'owned':
        # Fail-before uses the same current assertions against exactly the
        # previous projection module. It is a diagnostic, not a product PASS.
        projection = ROOT / 'server/historicalInventoryReport.ts'
        current_projection = projection.read_bytes()
        baseline_projection = subprocess.check_output([
            'git', 'show', 'f247e5c9a64f2fc00693dab4f217b85e38dd54a1:server/historicalInventoryReport.ts'
        ], cwd=ROOT)
        assert subprocess.check_output(['git','hash-object','--stdin'], input=baseline_projection, cwd=ROOT).decode().strip() == 'ca1cc791dc8f4520727928442bb1a65cf288c534'
        assert subprocess.check_output(['git','hash-object','--stdin'], input=current_projection, cwd=ROOT).decode().strip() == 'b29f1ad61ab445e79cbf7aba206accbbc96edc41'
        baseline_args = ['node','--experimental-strip-types','--test','--test-reporter=tap',
                         'tests/audit03-historical-report-projection.test.mjs']
        try:
            projection.write_bytes(baseline_projection)
            before = subprocess.run(baseline_args, cwd=ROOT, env=env,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            before_log = before.stdout.decode(errors='replace')
            (OUT/'projection-before.log').write_text(before_log)
        finally:
            projection.write_bytes(current_projection)
        expected_red = {
            'unverified opening omitted by the old quantity report cannot yield a false verified zero aggregate',
            'selected currency excludes unrelated unverified cards from the historical aggregate',
            'equal zero quantities in another warehouse never prove the selected warehouse COGS',
        }
        failed_names = set(re.findall(r'^not ok \\d+ - (.+)
        tests('financial-regression', BROAD)
        tests_tsx('full-financial-depth', DEEP)
        command('runtime', ['npm','run','check:runtime'])
        command('typescript', ['npm','run','lint'])
        config = OUT/'server-tsconfig.json'
        config.write_text(json.dumps({'compilerOptions':{'target':'ES2022','module':'NodeNext',
            'moduleResolution':'NodeNext','strict':True,'noEmit':True,'skipLibCheck':True,
            'types':['node'],'typeRoots':[str(ROOT/'node_modules/@types')],
            'allowImportingTsExtensions':True},'files':[str(ROOT/'server/historicalInventoryValuation.ts'),str(ROOT/'server/historicalInventoryReport.ts')]}))
        command('server-typescript', ['node_modules/.bin/tsc','--project',str(config)])
        command('web-build', ['npm','run','build'])
        command('hybrid-build', ['npm','run','build:hybrid'])
    elif args.mode == 'staged':
        # This is a real failing application acceptance check, not waived or masked.
        tests('current-report-acceptance', ['audit03-historical-report.test.mjs'])
        subprocess.run(['git','apply','--check',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        tests('experimental-focused', OWNED+['audit03-historical-report.test.mjs'])
        tests('experimental-compatibility', BROAD)
        tests_tsx('experimental-financial-depth', DEEP)
    else:
        # Unlike the earlier all-or-nothing throw patch, this opt-in service
        # MUST preserve the original report and all legacy consumers.
        tests('baseline-original-unified', ['unified-sqlite.test.ts'])
        optional = QA / 'SQLITE-REPORT-OPTIONAL-SAFE.patch'
        actual_blob = subprocess.check_output(['git','hash-object',str(optional)],cwd=ROOT).decode().strip()
        assert actual_blob == lock['optionalPatchBlobSha'], 'Optional patch changed after source review'
        subprocess.run(['git','apply','--check',str(optional)],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(optional)],cwd=ROOT,check=True)
        tests('optional-dated-and-legacy', ['audit03-optional-report-integration.test.mjs'])
        tests('optional-original-regression', BROAD)
        tests_tsx('optional-original-depth', DEEP)
        command('optional-source-typescript', ['node_modules/.bin/tsc','--ignoreConfig','--noEmit',
            '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext',
            '--types','node','--skipLibCheck','--allowImportingTsExtensions',
            'server/historicalInventoryReport.ts','server/historicalInventoryValuation.ts'])
finally:
    if shared.read_bytes() != original:
        shared.write_bytes(original)
    assert shared.read_bytes() == original
    (OUT/'shared-source-preserved.json').write_text(json.dumps({'sha256':hashlib.sha256(shared.read_bytes()).hexdigest(),
        'sourceUnchanged':True,'patchCommitted':False,'approval':'PENDING'},indent=2)+'\n')
    (OUT/'outcomes.json').write_text(json.dumps(results,indent=2)+'\n')
    manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in [ROOT/'server/historicalInventoryValuation.ts',ROOT/'server/historicalInventoryReport.ts',ROOT/'src/utils/balanceSheetInventoryEstimate.ts',
                  *ROOT.glob('tests/audit03-*'),*QA.glob('*')] if p.is_file()}
    (OUT/'source-sha256.json').write_text(json.dumps(manifest,indent=2)+'\n')
    (OUT/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n'
        for p in sorted(OUT.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
sys.exit(1 if any(r['exit'] for r in results) else 0)
, before_log, re.MULTILINE))
        diagnostic_ok = (before.returncode == 1 and failed_names == expected_red and
                         re.search(r'^# pass 8
        tests('financial-regression', BROAD)
        tests_tsx('full-financial-depth', DEEP)
        command('runtime', ['npm','run','check:runtime'])
        command('typescript', ['npm','run','lint'])
        config = OUT/'server-tsconfig.json'
        config.write_text(json.dumps({'compilerOptions':{'target':'ES2022','module':'NodeNext',
            'moduleResolution':'NodeNext','strict':True,'noEmit':True,'skipLibCheck':True,
            'types':['node'],'typeRoots':[str(ROOT/'node_modules/@types')],
            'allowImportingTsExtensions':True},'files':[str(ROOT/'server/historicalInventoryValuation.ts'),str(ROOT/'server/historicalInventoryReport.ts')]}))
        command('server-typescript', ['node_modules/.bin/tsc','--project',str(config)])
        command('web-build', ['npm','run','build'])
        command('hybrid-build', ['npm','run','build:hybrid'])
    elif args.mode == 'staged':
        # This is a real failing application acceptance check, not waived or masked.
        tests('current-report-acceptance', ['audit03-historical-report.test.mjs'])
        subprocess.run(['git','apply','--check',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        tests('experimental-focused', OWNED+['audit03-historical-report.test.mjs'])
        tests('experimental-compatibility', BROAD)
        tests_tsx('experimental-financial-depth', DEEP)
    else:
        # Unlike the earlier all-or-nothing throw patch, this opt-in service
        # MUST preserve the original report and all legacy consumers.
        tests('baseline-original-unified', ['unified-sqlite.test.ts'])
        optional = QA / 'SQLITE-REPORT-OPTIONAL-SAFE.patch'
        actual_blob = subprocess.check_output(['git','hash-object',str(optional)],cwd=ROOT).decode().strip()
        assert actual_blob == lock['optionalPatchBlobSha'], 'Optional patch changed after source review'
        subprocess.run(['git','apply','--check',str(optional)],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(optional)],cwd=ROOT,check=True)
        tests('optional-dated-and-legacy', ['audit03-optional-report-integration.test.mjs'])
        tests('optional-original-regression', BROAD)
        tests_tsx('optional-original-depth', DEEP)
        command('optional-source-typescript', ['node_modules/.bin/tsc','--ignoreConfig','--noEmit',
            '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext',
            '--types','node','--skipLibCheck','--allowImportingTsExtensions',
            'server/historicalInventoryReport.ts','server/historicalInventoryValuation.ts'])
finally:
    if shared.read_bytes() != original:
        shared.write_bytes(original)
    assert shared.read_bytes() == original
    (OUT/'shared-source-preserved.json').write_text(json.dumps({'sha256':hashlib.sha256(shared.read_bytes()).hexdigest(),
        'sourceUnchanged':True,'patchCommitted':False,'approval':'PENDING'},indent=2)+'\n')
    (OUT/'outcomes.json').write_text(json.dumps(results,indent=2)+'\n')
    manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in [ROOT/'server/historicalInventoryValuation.ts',ROOT/'server/historicalInventoryReport.ts',ROOT/'src/utils/balanceSheetInventoryEstimate.ts',
                  *ROOT.glob('tests/audit03-*'),*QA.glob('*')] if p.is_file()}
    (OUT/'source-sha256.json').write_text(json.dumps(manifest,indent=2)+'\n')
    (OUT/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n'
        for p in sorted(OUT.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
sys.exit(1 if any(r['exit'] for r in results) else 0)
, before_log, re.MULTILINE) is not None and
                         re.search(r'^# fail 3
        tests('financial-regression', BROAD)
        tests_tsx('full-financial-depth', DEEP)
        command('runtime', ['npm','run','check:runtime'])
        command('typescript', ['npm','run','lint'])
        config = OUT/'server-tsconfig.json'
        config.write_text(json.dumps({'compilerOptions':{'target':'ES2022','module':'NodeNext',
            'moduleResolution':'NodeNext','strict':True,'noEmit':True,'skipLibCheck':True,
            'types':['node'],'typeRoots':[str(ROOT/'node_modules/@types')],
            'allowImportingTsExtensions':True},'files':[str(ROOT/'server/historicalInventoryValuation.ts'),str(ROOT/'server/historicalInventoryReport.ts')]}))
        command('server-typescript', ['node_modules/.bin/tsc','--project',str(config)])
        command('web-build', ['npm','run','build'])
        command('hybrid-build', ['npm','run','build:hybrid'])
    elif args.mode == 'staged':
        # This is a real failing application acceptance check, not waived or masked.
        tests('current-report-acceptance', ['audit03-historical-report.test.mjs'])
        subprocess.run(['git','apply','--check',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        tests('experimental-focused', OWNED+['audit03-historical-report.test.mjs'])
        tests('experimental-compatibility', BROAD)
        tests_tsx('experimental-financial-depth', DEEP)
    else:
        # Unlike the earlier all-or-nothing throw patch, this opt-in service
        # MUST preserve the original report and all legacy consumers.
        tests('baseline-original-unified', ['unified-sqlite.test.ts'])
        optional = QA / 'SQLITE-REPORT-OPTIONAL-SAFE.patch'
        actual_blob = subprocess.check_output(['git','hash-object',str(optional)],cwd=ROOT).decode().strip()
        assert actual_blob == lock['optionalPatchBlobSha'], 'Optional patch changed after source review'
        subprocess.run(['git','apply','--check',str(optional)],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(optional)],cwd=ROOT,check=True)
        tests('optional-dated-and-legacy', ['audit03-optional-report-integration.test.mjs'])
        tests('optional-original-regression', BROAD)
        tests_tsx('optional-original-depth', DEEP)
        command('optional-source-typescript', ['node_modules/.bin/tsc','--ignoreConfig','--noEmit',
            '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext',
            '--types','node','--skipLibCheck','--allowImportingTsExtensions',
            'server/historicalInventoryReport.ts','server/historicalInventoryValuation.ts'])
finally:
    if shared.read_bytes() != original:
        shared.write_bytes(original)
    assert shared.read_bytes() == original
    (OUT/'shared-source-preserved.json').write_text(json.dumps({'sha256':hashlib.sha256(shared.read_bytes()).hexdigest(),
        'sourceUnchanged':True,'patchCommitted':False,'approval':'PENDING'},indent=2)+'\n')
    (OUT/'outcomes.json').write_text(json.dumps(results,indent=2)+'\n')
    manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in [ROOT/'server/historicalInventoryValuation.ts',ROOT/'server/historicalInventoryReport.ts',ROOT/'src/utils/balanceSheetInventoryEstimate.ts',
                  *ROOT.glob('tests/audit03-*'),*QA.glob('*')] if p.is_file()}
    (OUT/'source-sha256.json').write_text(json.dumps(manifest,indent=2)+'\n')
    (OUT/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n'
        for p in sorted(OUT.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
sys.exit(1 if any(r['exit'] for r in results) else 0)
, before_log, re.MULTILINE) is not None and
                         re.search(r'^# skipped 0
        tests('financial-regression', BROAD)
        tests_tsx('full-financial-depth', DEEP)
        command('runtime', ['npm','run','check:runtime'])
        command('typescript', ['npm','run','lint'])
        config = OUT/'server-tsconfig.json'
        config.write_text(json.dumps({'compilerOptions':{'target':'ES2022','module':'NodeNext',
            'moduleResolution':'NodeNext','strict':True,'noEmit':True,'skipLibCheck':True,
            'types':['node'],'typeRoots':[str(ROOT/'node_modules/@types')],
            'allowImportingTsExtensions':True},'files':[str(ROOT/'server/historicalInventoryValuation.ts'),str(ROOT/'server/historicalInventoryReport.ts')]}))
        command('server-typescript', ['node_modules/.bin/tsc','--project',str(config)])
        command('web-build', ['npm','run','build'])
        command('hybrid-build', ['npm','run','build:hybrid'])
    elif args.mode == 'staged':
        # This is a real failing application acceptance check, not waived or masked.
        tests('current-report-acceptance', ['audit03-historical-report.test.mjs'])
        subprocess.run(['git','apply','--check',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        tests('experimental-focused', OWNED+['audit03-historical-report.test.mjs'])
        tests('experimental-compatibility', BROAD)
        tests_tsx('experimental-financial-depth', DEEP)
    else:
        # Unlike the earlier all-or-nothing throw patch, this opt-in service
        # MUST preserve the original report and all legacy consumers.
        tests('baseline-original-unified', ['unified-sqlite.test.ts'])
        optional = QA / 'SQLITE-REPORT-OPTIONAL-SAFE.patch'
        actual_blob = subprocess.check_output(['git','hash-object',str(optional)],cwd=ROOT).decode().strip()
        assert actual_blob == lock['optionalPatchBlobSha'], 'Optional patch changed after source review'
        subprocess.run(['git','apply','--check',str(optional)],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(optional)],cwd=ROOT,check=True)
        tests('optional-dated-and-legacy', ['audit03-optional-report-integration.test.mjs'])
        tests('optional-original-regression', BROAD)
        tests_tsx('optional-original-depth', DEEP)
        command('optional-source-typescript', ['node_modules/.bin/tsc','--ignoreConfig','--noEmit',
            '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext',
            '--types','node','--skipLibCheck','--allowImportingTsExtensions',
            'server/historicalInventoryReport.ts','server/historicalInventoryValuation.ts'])
finally:
    if shared.read_bytes() != original:
        shared.write_bytes(original)
    assert shared.read_bytes() == original
    (OUT/'shared-source-preserved.json').write_text(json.dumps({'sha256':hashlib.sha256(shared.read_bytes()).hexdigest(),
        'sourceUnchanged':True,'patchCommitted':False,'approval':'PENDING'},indent=2)+'\n')
    (OUT/'outcomes.json').write_text(json.dumps(results,indent=2)+'\n')
    manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in [ROOT/'server/historicalInventoryValuation.ts',ROOT/'server/historicalInventoryReport.ts',ROOT/'src/utils/balanceSheetInventoryEstimate.ts',
                  *ROOT.glob('tests/audit03-*'),*QA.glob('*')] if p.is_file()}
    (OUT/'source-sha256.json').write_text(json.dumps(manifest,indent=2)+'\n')
    (OUT/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n'
        for p in sorted(OUT.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
sys.exit(1 if any(r['exit'] for r in results) else 0)
, before_log, re.MULTILINE) is not None and
                         projection.read_bytes() == current_projection)
        print(before_log, flush=True)
        results.append({'name':'projection-fail-before-diagnostic', 'command':baseline_args,
                        'baselineExit':before.returncode, 'expectedFailures':sorted(expected_red),
                        'actualFailures':sorted(failed_names), 'exit':0 if diagnostic_ok else 1})
        tests('projection-pass-after', ['audit03-historical-report-projection.test.mjs'])
        tests('owned-and-preserved', OWNED)
        tests('financial-regression', BROAD)
        tests_tsx('full-financial-depth', DEEP)
        command('runtime', ['npm','run','check:runtime'])
        command('typescript', ['npm','run','lint'])
        config = OUT/'server-tsconfig.json'
        config.write_text(json.dumps({'compilerOptions':{'target':'ES2022','module':'NodeNext',
            'moduleResolution':'NodeNext','strict':True,'noEmit':True,'skipLibCheck':True,
            'types':['node'],'typeRoots':[str(ROOT/'node_modules/@types')],
            'allowImportingTsExtensions':True},'files':[str(ROOT/'server/historicalInventoryValuation.ts'),str(ROOT/'server/historicalInventoryReport.ts')]}))
        command('server-typescript', ['node_modules/.bin/tsc','--project',str(config)])
        command('web-build', ['npm','run','build'])
        command('hybrid-build', ['npm','run','build:hybrid'])
    elif args.mode == 'staged':
        # This is a real failing application acceptance check, not waived or masked.
        tests('current-report-acceptance', ['audit03-historical-report.test.mjs'])
        subprocess.run(['git','apply','--check',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(QA/'SQLITE-REPORT-INTEGRATION.patch')],cwd=ROOT,check=True)
        tests('experimental-focused', OWNED+['audit03-historical-report.test.mjs'])
        tests('experimental-compatibility', BROAD)
        tests_tsx('experimental-financial-depth', DEEP)
    else:
        # Unlike the earlier all-or-nothing throw patch, this opt-in service
        # MUST preserve the original report and all legacy consumers.
        tests('baseline-original-unified', ['unified-sqlite.test.ts'])
        optional = QA / 'SQLITE-REPORT-OPTIONAL-SAFE.patch'
        actual_blob = subprocess.check_output(['git','hash-object',str(optional)],cwd=ROOT).decode().strip()
        assert actual_blob == lock['optionalPatchBlobSha'], 'Optional patch changed after source review'
        subprocess.run(['git','apply','--check',str(optional)],cwd=ROOT,check=True)
        subprocess.run(['git','apply',str(optional)],cwd=ROOT,check=True)
        tests('optional-dated-and-legacy', ['audit03-optional-report-integration.test.mjs'])
        tests('optional-original-regression', BROAD)
        tests_tsx('optional-original-depth', DEEP)
        command('optional-source-typescript', ['node_modules/.bin/tsc','--ignoreConfig','--noEmit',
            '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext',
            '--types','node','--skipLibCheck','--allowImportingTsExtensions',
            'server/historicalInventoryReport.ts','server/historicalInventoryValuation.ts'])
finally:
    if shared.read_bytes() != original:
        shared.write_bytes(original)
    assert shared.read_bytes() == original
    (OUT/'shared-source-preserved.json').write_text(json.dumps({'sha256':hashlib.sha256(shared.read_bytes()).hexdigest(),
        'sourceUnchanged':True,'patchCommitted':False,'approval':'PENDING'},indent=2)+'\n')
    (OUT/'outcomes.json').write_text(json.dumps(results,indent=2)+'\n')
    manifest={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()
        for p in [ROOT/'server/historicalInventoryValuation.ts',ROOT/'server/historicalInventoryReport.ts',ROOT/'src/utils/balanceSheetInventoryEstimate.ts',
                  *ROOT.glob('tests/audit03-*'),*QA.glob('*')] if p.is_file()}
    (OUT/'source-sha256.json').write_text(json.dumps(manifest,indent=2)+'\n')
    (OUT/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n'
        for p in sorted(OUT.iterdir()) if p.is_file() and p.name != 'SHA256SUMS'))
sys.exit(1 if any(r['exit'] for r in results) else 0)
