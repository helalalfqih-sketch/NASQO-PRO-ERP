"""Verify raw evidence. Successful verification is not a green browser gate."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

if not __debug__:
    sys.exit('Run with Python assertions enabled')
root = Path(__file__).resolve().parent
app = 'b1a0ee49db25993a79b18cfcde04da79216b1d27'


def read(name, checksum):
    path = root / name
    assert sha256(path.read_bytes()).hexdigest() == checksum
    archive = ZipFile(path)
    assert archive.testzip() is None
    if 'source' in archive.namelist():
        assert archive.read('source').decode().strip() == app
    return archive


python = read('python-16620173281.zip', '45277d6a85c5cf22766e0fa5d16c578a9bdeedb2d7230ab02a55c963dcdccd8f')
assert int(python.read('tests.exit')) == 0
assert b'Ran 49 tests' in python.read('tests.log')
assert python.read('tests.log').rstrip().endswith(b'\nOK')
assert b'skipped' not in python.read('tests.log')
assert python.read('public-tool.sha256').strip() == b'aaccc0774b240aa5304bdad2a49865e92f229ca73209ecb6eaafe75dc858e24e'

upgrade = read('installation-16620423185.zip', '1754f0d778f61c1561c131b8bcb9c1aae31df78653a2d268ad1b7845a01580a4')
assert int(upgrade.read('exit')) == 0
events = [json.loads(line) for line in upgrade.read('settings.jsonl').splitlines()]
named = {e['test']['id']: e['test']['name'] for e in events if e['type'] == 'testStart'}
completed = [e for e in events if e['type']=='testDone' and not e['hidden']]
assert len(completed)==18 and all(not e['skipped'] and e['result']=='success' for e in completed)
assert {named[e['testID']] for e in completed} == {
    f'archive v{v} to v11 / {case}' for v in range(1,7)
    for case in ('replay','bad fiscal metadata','orphan rollback')
}

review = read('review-latest-server-b1a0ee4.zip','4b6350c97207c2ca02b78b8a5e2b64a211453a627e2cd1e6b8f6656ef443a426')
cash = review.read(f'{app}/cash.log')
assert all(text in cash for text in (b'pass 29\n', b'fail 0\n', b'skipped 0\n'))
operations = root.parent / 'operations'
runner = sha256((operations / 'business-ops.mjs').read_bytes()).hexdigest()
runs = [json.loads((operations / name).read_text()) for name in ('business-ops.json','final.json')]
runs.append(json.loads(review.read(f'{app}/business-ops.json')))
for result, expected in zip(runs, (5,8,8)):
    assert result['runnerSha256']==runner and len(result['cases'])==8
    assert sum(c['status']=='PASS' for c in result['cases'])==expected
    assert result['sha']==(app if expected==8 else 'c4b0512226efe8364c16c2b06aa5765b61c6bdec')
assert all(not c['reopen']['trialMismatches'] for c in runs[-1]['cases'] if 'reopen' in c)

browser = read('browser-comparison-16620113219.zip', '220cad14ff75eab89fdbf538c8d790405de8ee391fd3cdcb5fb9a9b15c547cc1')
baseline = json.loads(browser.read('comparable-baseline.json'))
current = json.loads(browser.read('browser-48982642840.json'))
assert baseline.keys() <= current.keys()
assert json.loads(browser.read('browser-delta.json')) == {'added':[], 'absent':[], 'changed':{}}
changes = Counter((baseline.get(k,{}).get('status','new'),v['status']) for k,v in current.items())
assert changes == {('passed','passed'):42, ('failed','passed'):17, ('timedOut','timedOut'):14,
                   ('failed','failed'):4, ('timedOut','passed'):2, ('new','passed'):2,
                   ('skipped','skipped'):1, ('failed','skipped'):1}
print(app, 'Python 49/49, installed schema 18/18, transfer 29/29, business workflow 5/8 -> 8/8')
print('Browser FAIL, unchanged unresolved failures and no new failures', changes)
