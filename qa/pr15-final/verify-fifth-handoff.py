"""Read immutable GitHub runs and validate only synthetic PR 15 acceptance artifacts."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

REPO = 'helalalfqih-sketch/NASQO-PRO-ERP'
APP = '1d78e041eec786b449e275a36b1e1bdc8b44d818'
APK = 'b69164048a2f9a1c6f2402c1a4da11a961f25c60f5a7f9e8f8317f8f0b2843ec'
FIRST_QA = '5380b9aa77159126e9627b925e4d608065adfb98'
FINAL_QA = '95b05d591a7558d3c79f061be5f2c77b0175040e'
assert os.environ['GITHUB_REPOSITORY'] == REPO
out = Path('verified-handoff')
out.mkdir(exist_ok=True)
artifacts, runs = [], {}
def gh(path):
    return json.loads(subprocess.check_output(['gh','api',f'repos/{REPO}/{path}']))
def run(number, sha, jobs):
    data = gh(f'actions/runs/{number}')
    assert data['head_sha']==sha and data['status']=='completed', (number,data['status'],data['head_sha'])
    entries=gh(f'actions/runs/{number}/jobs?per_page=100')['jobs']
    passed={job['name']: job['id'] for job in entries if job['conclusion']=='success'}
    assert set(jobs)<=passed.keys(),(number,tuple(passed),jobs)
    runs[str(number)]={'sha':sha,'conclusion':data['conclusion'],'jobs':{j['name']:j['conclusion'] for j in entries}}
def archive(number,name,tmp):
    matches=[x for x in gh(f'actions/runs/{number}/artifacts?per_page=100')['artifacts'] if x['name']==name and not x['expired']]
    assert len(matches)==1,(number,name)
    meta=matches[0]
    path=Path(tmp)/f"{meta['id']}.zip"
    with path.open('wb') as f:
        subprocess.run(['gh','api',f"repos/{REPO}/actions/artifacts/{meta['id']}/zip"],stdout=f,check=True)
    with path.open('rb') as f:
        digest='sha256:'+hashlib.file_digest(f,'sha256').hexdigest()
    assert digest==meta['digest'] and path.stat().st_size==meta['size_in_bytes'], (name,digest)
    artifacts.append({'run':number,'name':name,'id':meta['id'],'bytes':path.stat().st_size,'digest':digest})
    print('Verified archive', number, name, meta['id'], digest, flush=True)
    return zipfile.ZipFile(path)
def read(z,file):
    return z.read(file).decode('utf-8')
def data(z,file):
    return json.loads(read(z,file))
def tally(z,suite):
    log=re.sub(r'\x1b\[[0-9;]*m', '', read(z,suite+'.log'))
    totals={k:int(re.findall(r'^.*?\b'+k+r' (\d+)\s*$',log,re.M)[-1]) for k in ('tests','pass','fail','skipped')}
    return {**totals,'exit':int(read(z,suite+'.exit'))}
run(48971411986,APP,['evidence'])
run(48971411957,APP,['build-and-package'])
run(48971411985,APP,['flutter-hybrid','Home Android API 30','Home Android API 36'])
run(48971487197,FIRST_QA,['boundaries','Flutter files omitted by the standard job'])
run(48972092875,FINAL_QA,['built'])
run(48971487213,FIRST_QA,[f'{s} Android API {i}' for s in ('fiscal','currency') for i in (30,36)])
run(48972092819,FINAL_QA,['admin Android API 36'])
summary={'app':APP,'financial':{},'device':{},'runs':runs}
with tempfile.TemporaryDirectory() as tmp:
    with archive(48971411986,'pr15-fifth-financial-evidence',tmp) as z:
        assert APP in read(z,'heads.txt')
        expected={'third':(21,0),'historical':(13,0),'peer-before':(9,8),'peer-after':(17,0),
                  'authority-before':(0,2),'authority-after':(2,0),'fifth':(15,0),'original-gap':(3,0),
                  'history-boundaries':(12,0),'existing-finance':(47,0),'currency-before':(0,1),'currency-after':(1,0)}
        for suite,(passed,failed) in expected.items():
            stats=tally(z,suite)
            assert (stats['pass'],stats['fail'],stats['exit'])==(passed,failed,int(bool(failed))), (suite,stats)
            summary['financial'][suite]=stats
        assert all(int(read(z,k+'.exit'))==0 for k in ('historical-journals','server-typecheck','frontend-typecheck','candidate-erp-oracle'))
        all_controls=data(z,'historical-journals.json')
        assert len(all_controls)==4
        current={r['mode']:r for r in all_controls if r['writer']=='candidate'}
        first,last=current['first-return'],current['consumed-return']
        assert first['ledgerRows']==first['journalCount']==1 and last['ledgerRows']==last['journalCount']==0
        assert (first['after']['quantity'],first['after']['exactMinor'])==(5,5000)
        assert (last['after']['quantity'],last['after']['exactMinor'])==(4,4000)
        assert any(r['role']=='cost' and r['credit']==1000 for r in first['legs'])
        assert any(r['role']=='inventory' and r['debit']==1000 for r in first['legs'])
        assert all(x['integrity']=='ok' and x['foreignKeyErrors']==0 for x in all_controls)
        summary['financial']['journalControls']=all_controls
    with archive(48972092875,'pr15-final-fully-built-profile',tmp) as z:
        assert read(z,'source-sha.txt').strip()==APP
        names=[n for n in z.namelist() if n.endswith('.json') and 'comparison' in n]
        assert len(names)==1,names
        profile=data(z,names[0])
        assert profile['source']==APP and profile['added']==[] and profile['changed']==[]
        assert profile['actual']['passed']==427 and profile['actual']['failed']==len(profile['retained'])==7
        assert profile['actual']['skipped']==0 and profile['rawExit']==1
        summary['web']=profile
        http=read(z,'admin-http.log')
        assert '"survivors":26' in http and '"staleStatus":409' in http
        summary['adminHttp']={'partialSizes':[0,1,25],'stale':409,'confirmedDelete':1,'survivors':26}
    with archive(48971487197,'pr15-final-extra-boundaries',tmp) as z:
        assert int(read(z,'candidate.exit'))==0 and 'pass 3' in read(z,'candidate.log')
    with archive(48971487197,'pr15-flutter-complement',tmp) as z:
        assert APP==read(z,'source-sha.txt').strip()
        raw=read(z,'flutter-complement.log')
        assert '+1 ~2: All tests passed!' in raw and all(n in raw for n in ('NASQO_PRIVATE_LEGACY_BACKUP','NASQO_PRIVATE_EXISTING_DB'))
    with archive(48971411985,'nasqo-hybrid-debug-apk',tmp) as z:
        assert z.namelist()==['app-debug.apk'],z.namelist()
        with z.open('app-debug.apk') as f:
            apk=hashlib.file_digest(f,'sha256').hexdigest()
        assert apk==APK,(apk,APK)
        summary['apkSha256']=apk
    for api in (30,36):
        for scenario in ('fiscal','currency'):
            with archive(48971487213,f'pr15-fifth-{scenario}-api-{api}',tmp) as z:
                assert read(z,'apk.sha256').split()[0]==apk
                if scenario=='fiscal':
                    d=data(z,'third-fiscal-acceptance.json')
                    assert d['unchangedRejectedTables']==27 and d['closedBaselines']==0 and d['openingCountAfterSecondRestart']==1
                    assert d['openInventoryQuantity']==2 and d['openInventoryValueMinor']==d['openingDebits']==d['openingCredits']==1000
                    assert d['sqliteIntegrity']=='ok' and d['foreignKeys']==[]
                    before=data(z,'before-rejections.json')['tables']
                    assert len(before)==27
                    for blocked in ('invalid-calendar','prior-day','inclusive-leap-day','closed-metadata'):
                        assert data(z,'after-'+blocked+'.json')['tables']==before
                    assert data(z,'after-invalid-native.json')['tables']==data(z,'before-invalid-native.json')['tables']
                    export=z.read('qa-round3.back')
                    assert hashlib.sha256(export).hexdigest()==d['nativeBackupSha']
                    envelope=json.loads(export)
                    assert envelope['format']=='nasqo-android-backup-v1'
                    assert hashlib.sha256(envelope['payload'].encode()).hexdigest()==envelope['sha256']
                    persisted=data(z,'after-restore-restart.json')
                    reopened=data(z,'reopened-native-still-closed.json')
                    applied=data(z,'open-period-applied.json')
                    twice=data(z,'open-period-second-initialization.json')
                    for field in ('historicalInput','cutovers','stock','openingLegs','sourceLedger','readinessMarker'):
                        assert persisted[field]==reopened[field] and applied[field]==twice[field],field
                    assert len(applied['cutovers'])==len(twice['openings'])==1
                    assert len([r for r in applied['sourceLedger'] if r['id']=='historical-purchase'])==1
                    assert sorted((l['debit_minor'],l['credit_minor']) for l in applied['openingLegs'])==[(0,1000),(1000,0)]
                else:
                    d=data(z,'currency-acceptance.json')
                    assert [(r['minor'],r['totals']) for r in d['results']]==[(1000,[1000,1000]),(200,[200,200])]
                    assert d['sqlite']['integrity']=='ok' and d['sqlite']['foreignKeys']==[]
                    for code,value in [('sar',1000),('usd',200)]:
                        legs=[l for l in d['sqlite']['legs'] if l['id']=='qa-currency-'+code]
                        assert {l['currency'] for l in legs}=={code}
                        assert sorted((l['debit_minor'],l['credit_minor']) for l in legs)==[(0,value),(value,0)]
                        assert len(z.read('currency-'+code+'.png'))>1000
                assert str(d['sdk'])==str(api) and d['source']==APP and d['apk']==apk
                summary['device'][f'{scenario}-{api}']=d
    with archive(48972092819,'pr15-fifth-admin-api-36',tmp) as z:
        d=data(z,'admin-acceptance.json')
        assert d['source']==APP and d['apk']==apk and d['created']==27 and d['survivorsAfterRestart']==26
        assert d['cancelled'] and d['staleRejected'] and d['rejectedOmissions']==[0,1,25]
        assert (d['visibleFirstPage'],d['visibleFiltered'],d['integrity'],d['foreignKeyErrors'])==(25,1,'ok',0)
        assert d['explicitlyDeleted']=='qa-employee-26' and len(d['protected'])==8
        summary['device']['admin-36']=d
summary['artifacts']=artifacts
(out/'acceptance.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n')
(out/'source-artifacts.sha256').write_text(''.join(f"{a['digest'][7:]}  {a['id']}-{a['name']}.zip\n" for a in artifacts))
print('Exact app SHA',APP,'APK',apk)
for a in artifacts:print(a['id'],a['name'],a['digest'])
print('Independent raw archive assertions passed.')
