from pathlib import Path
import hashlib,json,re,subprocess,posixpath
ROOT=Path('/workspace/scratch/a268f0e4556b/NASQO-PRO-ERP')
QA=ROOT/'qa/claude-financial-closure/20261213-a268'
OUT=QA/'coverage'
OUT.mkdir(exist_ok=True)
execution=json.loads((QA/'final-candidate/financial-execution.json').read_text())
source=execution['source_sha']
published_ref='5169a46398d977a18ed88e0c238357482873f7ca'
raw=(QA/'final-candidate/financial-continuation.tap').read_bytes()
assert hashlib.sha256(raw).hexdigest()==execution['raw_log_sha256']
files=[]
queue=list(execution['test_source_hashes'])
imported_by={}
for path in queue:
    expected=execution['test_source_hashes'].get(path)
    data=subprocess.check_output(['git','show',source+':'+path],cwd=ROOT)
    actual=hashlib.sha256(data).hexdigest()
    if expected is not None: assert actual==expected,(path,actual,expected)
    blob=hashlib.sha1(('blob '+str(len(data))+'\0').encode()+data).hexdigest()
    text=data.decode()
    declarations=[]
    for match in re.finditer(r'\b(?:test|it)\(\s*([\'"`])(.*?)\1',text,re.S):
        title=match.group(2)
        if '\n' in title: continue
        concatenated=bool(re.match(r'\s*\+',text[match.end():]))
        pattern='^'+'.*'.join(re.escape(x) for x in re.split(r'\$\{[^}]+\}',title))+('.*' if concatenated else '')+'$'
        declarations.append({'template':title,'line':text.count('\n',0,match.start())+1,'regex':pattern})
    for match in re.finditer(r'\bimport\s+[\'\"](\.[^\'\"]+\.test\.[^\'\"]+)[\'\"]',text):
        dependency=posixpath.normpath(posixpath.join(posixpath.dirname(path),match.group(1)))
        imported_by.setdefault(dependency,[]).append(path)
        if dependency not in queue: queue.append(dependency)
    files.append({'path':path,'git_blob':blob,'sha256':actual,'matches_execution_manifest':True if expected is not None else None,'transitively_imported_by':imported_by.get(path,[]),'source_url':'https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/'+published_ref+'/'+path,'declarations':declarations,'text':text})
cases=[]
for line_number,line in enumerate(raw.decode().splitlines(),1):
    match=re.fullmatch(r'(ok|not ok) (\d+) - (.*)',line)
    if not match:continue
    status,number,title=match.groups()
    candidates=[]
    for file in files:
        hits=[d for d in file['declarations'] if re.fullmatch(d['regex'],title)]
        for hit in hits:candidates.append({'path':file['path'],'git_blob':file['git_blob'],'declaration_line':hit['line'],'declaration_template':hit['template'],'source_url':file['source_url']+'#L'+str(hit['line'])})
        if not hits and title in file['text']:
            pos=file['text'].index(title)
            candidates.append({'path':file['path'],'git_blob':file['git_blob'],'literal_line':file['text'].count('\n',0,pos)+1,'source_url':file['source_url']})
    # These variable-leading expressions were independently read at the pinned
    # source; retain their actual declaration line rather than guessing a title.
    ordinal=int(number)
    manual=None
    if ordinal in [187,189]: manual=('tests/invoice-catalog-currency.test.mjs',18,"kind+' defaults are same-currency only, with no automatic conversion'")
    if ordinal in [188,190]: manual=('tests/invoice-catalog-currency.test.mjs',24,"kind+' rejects conflicting selection before any row or history mutation'")
    if 295<=ordinal<=302: manual=('tests/settlement-boundaries.test.mjs',290,"kind + ' ' + payment + ' ' + direction + ' reconciles the register, trial, snapshot and reversal'")
    if 304<=ordinal<=306: manual=('tests/settlement-boundaries.test.mjs',341,"kind + ' draft enforces the period lock and rejects inconsistent restored legs or reverse links'")
    if not candidates and manual:
        path,decl_line,expression=manual
        file=next(f for f in files if f['path']==path)
        assert expression in file['text'].splitlines()[decl_line-1]
        candidates.append({'path':path,'git_blob':file['git_blob'],'declaration_line':decl_line,'declaration_expression':expression,'mapping':'reviewed variable-leading expression','source_url':file['source_url']+'#L'+str(decl_line)})
    cases.append({'id':'T'+number.zfill(3),'tap_ordinal':ordinal,'tap_line':line_number,'status':'PASS' if status=='ok' else 'FAIL','title':title,'source_candidates':candidates})
assert len(cases)==331 and all(c['status']=='PASS' for c in cases)
for file in files:
    del file['text']
    for d in file['declarations']:del d['regex']
manifest={'source_sha':source,'published_tree_alias':'5169a46398d977a18ed88e0c238357482873f7ca','tree':'8218bf80e452f55abebbaadd48ef59a6563d6d0e','raw_tap_sha256':hashlib.sha256(raw).hexdigest(),'execution':execution,'selected_test_file_count':33,'additional_transitive_test_file_count':len(files)-33,'test_files':files,'cases':cases,'index_policy':'TAP ordinals are observed PASS results. Source candidates match literal, concatenation prefix or dynamic template; specific variable-leading expressions are manually reviewed. Ambiguous candidates are retained, not silently resolved. Coverage conclusions are separate manual review.','unmatched_cases':[c['id'] for c in cases if not c['source_candidates']]}
(OUT/'C1-TAP-SOURCE-INDEX.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'files':len(files),'cases':len(cases),'all_hashes_match':True,'unmatched':[(c['id'],c['title']) for c in cases if not c['source_candidates']],'ambiguous':[(c['id'],len(c['source_candidates'])) for c in cases if len(c['source_candidates'])>1]},ensure_ascii=False,indent=2))

