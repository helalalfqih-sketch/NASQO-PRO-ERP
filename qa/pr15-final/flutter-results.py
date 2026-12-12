from pathlib import Path
import json,sys
path=Path(sys.argv[1]);tests={};done={};errors={};suites={}
for raw in path.read_text().splitlines():
 try:evt=json.loads(raw)
 except ValueError: continue
 for evt in (evt if isinstance(evt,list) else [evt]):
  if not isinstance(evt,dict): continue
  typ=evt.get('type')
  if typ=='suite':suites[evt['suite']['id']]=evt['suite']['path']
  if typ=='testStart':tests[evt['test']['id']]=evt['test']
  if typ=='testDone':done[evt['testID']]=evt
  if typ=='error':errors.setdefault(evt['testID'],[]).append(evt.get('error'))
cases=[]
for idx,r in done.items():
 t=tests[idx]
 if r.get('hidden') and r.get('result')=='success':continue
 status='skipped' if r.get('skipped') else r.get('result')
 source=suites.get(t.get('suiteID'),'').split('/flutter_app/')[-1]
 cases.append({'file':source,'name':t['name'],'result':status,'skipReason':t.get('metadata',{}).get('skipReason'),'errors':errors.get(idx,[])})
from collections import Counter
counts=dict(Counter(x['result'] for x in cases))
print(json.dumps({'counts':counts,'skipsAndFailures':[x for x in cases if x['result']!='success']},ensure_ascii=False))
Path(sys.argv[2]).write_text(json.dumps({'counts':counts,'cases':cases},ensure_ascii=False,indent=2)+'\n')
