"""Complete the real invoice focus-return regression without changing mobile runtime."""
from pathlib import Path
import hashlib,json
root=Path.cwd();report=root/'qa-evidence/audit02-stage/changed-blobs.json'
manifest=json.loads(report.read_text())
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
changes={
'src/Prototype.tsx':('''  const dismissKeyboard = useCallback(() => {
    keyboard.hide();
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) activeElement.blur();
  }, [keyboard]);''','''  const dismissKeyboard = useCallback(() => {
    // A keyboard dismissal may blur its text editor, but must not erase the
    // named action that opens a dialog. The focus scope needs that origin.
    const action = document.activeElement instanceof HTMLElement &&
      document.activeElement.matches('button,a[href],[role="button"]')
      ? document.activeElement : null;
    keyboard.hide();
    if (action?.isConnected && !action.closest('[inert],[aria-hidden="true"]')) {
      action.focus({ preventScroll: true });
    } else {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) activeElement.blur();
    }
  }, [keyboard]);'''),
'src/components/SmartHome.tsx':('''  const run=(fn:()=>void)=>{keyboard.hide();fn();};''','''  const run=(fn:()=>void)=>{
    const action=document.activeElement instanceof HTMLElement &&
      document.activeElement.matches('button,a[href],[role="button"]') ? document.activeElement : null;
    keyboard.hide();
    if(action?.isConnected&&!action.closest('[inert],[aria-hidden="true"]'))action.focus({preventScroll:true});
    fn();
  };''')}
for path,(before,after) in changes.items():
 data=(root/path).read_bytes();assert blob(data)==manifest[path]['after'],path
 source=data.decode();assert source.count(before)==1,(path,'unique source anchor')
 data=source.replace(before,after).encode();(root/path).write_bytes(data)
 manifest[path]['after']=blob(data);manifest[path]['sha256']=hashlib.sha256(data).hexdigest()
report.write_text(json.dumps(manifest,indent=2))
print('MODAL_ORIGIN_PRESERVED; NO_RUNTIME_FILE_CHANGED')
