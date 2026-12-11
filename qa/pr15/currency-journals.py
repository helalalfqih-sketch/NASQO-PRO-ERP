"""Read only the synthetic emulator's persisted journal legs for UI reconciliation."""
import json, os, sqlite3, subprocess, tempfile
from pathlib import Path
def adb(*a): return subprocess.check_output(['adb', *a],timeout=20)
assert os.environ.get('GITHUB_ACTIONS')=='true' and adb('get-serialno').strip().startswith(b'emulator-')
pkg='com.indexesstore.nasqo_pro_erp'
name='nasqo_pro_erp.db'
with tempfile.TemporaryDirectory() as tmp:
 root=Path(tmp)
 names=adb('shell','run-as',pkg,'ls','databases').decode().split()
 assert name in names
 for file in (name,name+'-wal',name+'-journal'):
  if file in names: (root/file).write_bytes(adb('exec-out','run-as',pkg,'cat','databases/'+file))
 with sqlite3.connect(root/name) as db:
  db.row_factory=sqlite3.Row
  legs=[dict(r) for r in db.execute("SELECT j.id,j.currency,a.name,l.debit_minor,l.credit_minor FROM journal_entries j JOIN journal_lines l ON l.journal_id=j.id JOIN accounts a ON a.id=l.account_id ORDER BY j.id,a.name")]
  integrity=db.execute('PRAGMA integrity_check').fetchone()[0]
  fk=list(db.execute('PRAGMA foreign_key_check'))
  assert integrity=='ok' and not fk
print(json.dumps({'legs':legs,'integrity':integrity,'foreignKeys':fk},ensure_ascii=False))
