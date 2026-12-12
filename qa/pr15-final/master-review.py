import collections,hashlib,subprocess,json,os,pathlib,tempfile,zipfile,sys,re
from pathlib import Path
import io
repo=os.environ['GITHUB_REPOSITORY']
out=Path('results')
out.mkdir(exist_ok=True)
def api(route):
 return subprocess.check_output(['gh','api',f'repos/{repo}/actions/{route}'])
def archives(run,sha):
 head=json.loads(api('runs/'+str(run)))
 assert head['status']=='completed', head['status']
 evidence=[]
 for a in json.loads(api(f'runs/{run}/artifacts'))['artifacts']:
  data=api(f'artifacts/{a["id"]}/zip')
  assert 'sha256:'+hashlib.sha256(data).hexdigest()==a['digest']
  z=zipfile.ZipFile(io.BytesIO(data))
  assert z.read('source').decode().strip()==sha
  print(run,a['name'],a['id'],a['digest'])
  evidence.append({k:a[k] for k in ['name','digest','id']})
  yield z
 (out/f'{run}-digests.json').write_text(json.dumps(evidence))
def browser(run,sha):
 results={}
 for z in archives(run,sha):
  for log in z.namelist():
   if not log.endswith('.exit'):continue
   spec=log[:-5]
   key=spec+'.json'
   if key not in z.namelist():
    print('HARNESS FAILURE',spec,z.read(spec+'.log').decode()[-500:])
    results[spec]={'status':'harness-error'}
    continue
   def walk(group,context):
    for g in group.get('suites',[]):walk(g,context+[g['title']])
    for t in group.get('specs',[]):
     for tt in t['tests']:
      label=" / ".join([spec,*context[1:],t['title']])
      assert label not in results,label
      s=tt['results'][-1]
      msg=re.sub(r'\x1b\[[0-9;]*m','',s.get('error',{}).get('message',''))
      cause=next((k for k in ['ERR_CONNECTION_REFUSED','ENOENT','Target page','strict mode violation','Test timeout','Timeout','toBeVisible','toHaveCount','toEqual'] if k in msg),'')
      results[label]=dict(status=s['status'],cause=cause,message=msg[:1500],location=t.get('line'))
      if s['status']!='passed':print(label[:118],s['status'],cause,msg[:190].replace('\n',' '))
   walk(json.loads(z.read(key)),[])
 (out/f'browser-{run}.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
 print(run,collections.Counter(r['status'] for r in results.values()))
 return results
app=os.environ['REVIEW_SHA']
for z in archives(os.environ['TEST_RUN'],app):
 if 'flutter.jsonl' in z.namelist():
  for f in ['flutter.jsonl','flutter.exit','analyze.exit','analyze.log']:
   (out/f).write_bytes(z.read(f))
  print('FLUTTER RC',z.read('flutter.exit'),'ANALYSIS RC',z.read('analyze.exit'))
  subprocess.run(['python3','qa/pr15-final/flutter-results.py',str(out/'flutter.jsonl'),str(out/'flutter-summary.json')],check=True,stdout=subprocess.DEVNULL)
  a=json.loads((out/'flutter-summary.json').read_text())
  print(a['counts'])
  for r in a['cases']:
   if r['result']!='success':print(r['file'],r['name'][:100],str(r['errors'])[:400])
 if 'built.log' in z.namelist():
  for r in z.read('built.log').decode().splitlines():
   if r.startswith('{"summary"') or '"status":"fail"' in r:print(r[:650])
for z in archives(os.environ['PERF_RUN'],app):
 for f in z.namelist():
  if f.endswith('.json'):
   x=json.loads(z.read(f));(out/f).write_bytes(z.read(f))
   if 'results' in x:
    for row in x['results']:print('SERVER',row['size'],str(row['summaryMs'])[:440])
   else:print('NATIVE',f,list(x.keys()),str(x.get('ms') or x.get('timings') or x)[:950])
base=browser(48977561887,'1d78e041eec786b449e275a36b1e1bdc8b44d818')
reference=browser(48978651220,"1d78e041eec786b449e275a36b1e1bdc8b44d818")
assert reference and all(k in base and ("design-qa" in k or "reference-qa" in k) for k in reference)
base.update(reference)
(out/"comparable-baseline.json").write_text(json.dumps(base,ensure_ascii=False,indent=2))
cand=browser(os.environ['BROWSER_RUN'],app)
def failures(x):
 return {k for k,v in x.items() if v['status'] not in ('passed','skipped')}
delta=dict(added=sorted(failures(cand)-failures(base)),absent=sorted(base.keys()-cand.keys()),changed={k:[base[k],cand[k]] for k in failures(cand)&failures(base) if base[k].get('cause')!=cand[k].get('cause')})
print('NEW / ABSENT / CHANGED',delta['added'],delta['absent'],list(delta['changed']))
(out/'browser-delta.json').write_text(json.dumps(delta,ensure_ascii=False,indent=2))
