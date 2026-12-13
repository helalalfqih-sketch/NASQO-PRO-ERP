#!/usr/bin/env python3
"""Read-only structural comparison; writes only this review's evidence JSON."""
import copy
import hashlib
import json
import re
import subprocess
from pathlib import Path
import yaml

REPO=Path('/workspace/scratch/a268f0e4556b/NASQO-PRO-ERP')
BASE='4ba1f28759ff8934e9e8a3f1978ee45360aca1b4'
CANDIDATE='c110e16ec20fb8d8a180c9117fc1ebddd3276796'
REMOTE='5169a46398d977a18ed88e0c238357482873f7ca'
BRANCH='agent/claude-financial-closure-20261213-a268'
V6='integration/nasqo-final-closure-20261213-v5'
PATH='.github/workflows/gpt-master-reconciled-acceptance.yml'
OUT=Path(__file__).with_name('WORKFLOW-BINDING-REVIEW.json')
def git(*args): return subprocess.check_output(['git',*args],cwd=REPO,text=True).strip()
old_text=git('show',BASE+':'+PATH)
new_text=git('show',CANDIDATE+':'+PATH)
old=yaml.safe_load(old_text)
new=yaml.safe_load(new_text)
normalized=copy.deepcopy(new)
trigger_key='on' if 'on' in normalized else True
normalized[trigger_key]['push']['branches'].remove(BRANCH)
steps=normalized['jobs']['web-and-financial']['steps']
added=[s for s in steps if s.get('name')=='Execute complete financial continuation regression on the exact source']
assert len(added)==1
steps.remove(added[0])
assert added[0]['if']=="${{ (success() || failure()) && github.ref_name == '"+BRANCH+"' }}"
assert added[0]['env']=={'NODE_ENV':'test'}
run=added[0]['run']
assert 'test "$(git rev-parse HEAD)" = "$GITHUB_SHA"' in run
assert 'financial_exit=$?' in run and 'exit "$financial_exit"' in run
assert 'set +e' in run and 'set -e' in run
assert 'continue-on-error' not in added[0]
assert 'unset NASQO_SQLITE_PATH' in run
tests=re.findall(r'tests/[A-Za-z0-9_.-]+\.(?:mjs|ts)',run)
assert len(tests)==33 and len(set(tests))==33
for path in tests: git('cat-file','-e',CANDIDATE+':'+path)
def normalize(v):
    if isinstance(v,dict): return {k:normalize(value) for k,value in v.items()}
    if isinstance(v,list): return [normalize(value) for value in v]
    if isinstance(v,str):
        v=v.replace(" || github.ref_name == '"+BRANCH+"'",'')
        v=v.replace(' || "$GITHUB_REF_NAME" == "'+BRANCH+'"','')
        v=v.replace("(github.ref_name == '"+V6+"')","github.ref_name == '"+V6+"'")
    return v
assert normalize(normalized)==old, 'An original workflow property changed beyond the authorized branch binding and added step'
expanded=lambda document:sum(len(j.get('strategy',{}).get('matrix',{}).get('include',[None])) for j in document['jobs'].values())
result={
 'decision':'ACCEPT_SCOPED_WORKFLOW_PRESERVATION_ONLY',
 'baseline_sha':BASE,'local_candidate_sha':CANDIDATE,'remote_candidate_sha':REMOTE,
 'remote_tree_verified_separately_via_github':'8218bf80e452f55abebbaadd48ef59a6563d6d0e',
 'local_tree':git('rev-parse',CANDIDATE+'^{tree}'),
 'baseline_blob':git('rev-parse',BASE+':'+PATH),
 'candidate_blob':git('rev-parse',CANDIDATE+':'+PATH),
 'baseline_expanded_jobs':expanded(old),'candidate_expanded_jobs':expanded(new),
 'job_definitions':list(old['jobs']),
 'original_structure_after_exact_allowed_normalization':'identical',
 'original_commands_matrices_artifacts_timeouts_permissions':'preserved',
 'added_branch':BRANCH,'added_financial_files':tests,
 'added_step_exit_propagation':True,
 'scope_limit':'Static source preservation, not proof of CI completion, installed Android, production signing, complete business coverage or closure',
 'workflow_path':PATH,'command':'python qa/claude-financial-closure/20261213-a268/contracts/verify-workflow-binding.py',
 'new_step_label_caveat':'The word complete labels a 33-file regression invocation; it does not establish the full original ACC/INV/JOURNAL acceptance matrix.'
}
assert result['baseline_expanded_jobs']==result['candidate_expanded_jobs']==12
OUT.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(result,ensure_ascii=False,indent=2))
