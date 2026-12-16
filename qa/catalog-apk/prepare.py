"""Compose an installed-only regression from immutable onboarding, editor and SQLite controls."""
from pathlib import Path
import os
import subprocess

SOURCE = 'a19380205d3bbff7256281c61f81f0f9b9bb46e3'
CONTROLS = '6251393cb4652fd353363379e9c57168063c2492'
ONBOARD = '5a8759390cf4986c922e58c6f95d72c5292eb94b'
PICKER = 'c11122fb4e907619b15f6b5328f31061dee49dc6'


def git(*args):
    return subprocess.check_output(['git', *args], text=True).rstrip()


def read(ref, path, blob):
    oid = git('rev-parse', ref + ':' + path)
    assert oid == blob, (oid, blob)
    return git('cat-file', 'blob', oid) + '\n'


def once(source, text, replacement):
    assert source.count(text) == 1, text
    return source.replace(text, replacement)


def between(source, start, stop):
    assert source.count(start) == source.count(stop) == 1
    assert source.index(start) < source.index(stop)
    return source[source.index(start):source.index(stop)]


if not __debug__:
    raise RuntimeError('QA assertions must be enabled')
assert git('rev-parse', 'HEAD') == os.environ['AUDIT06_TARGET'] == SOURCE
assert os.environ['APK_SOURCE'] == SOURCE
base = read(ONBOARD, 'qa/acc001-installed/verify_android_rejections.ts',
            '3105aafd69aeeed1e78d509dcebc2d5201980daf')
editor = read(CONTROLS, 'qa/catalog-restore/scenario.inc', '368253efc5aa33786a8d19d6a8333d300068d318')
posted = read(CONTROLS, 'qa/catalog-native/scenario.inc', 'd195e9a71cd96400048c1d0c5f494b2fc8f23c17')
oracle = read(CONTROLS, 'qa/catalog-native/verify.py', '338fbb55d6967f6f876f4d249360bb403eb84d64')

# Keep the actual offline WebView bootstrap, real first-run setup and force-stopped DB capture.
end = "  assert.equal(initial.inventory.length,0);"
assert base.count(end) == 1
driver = base.partition(end)[0] + end + '\n'
driver = once(driver, between(driver, 'function compareExact(', 'let {browser,page}=await connect();'), '')
driver = once(driver, between(driver, 'const results: Array<', 'const digest='), '')
driver = once(driver, 'let seeded=false;', '')
hook = '    return {browser:{close:()=>device.close()},page};'
driver = once(driver, hook, Path('qa/catalog-apk/installed.inc').read_text() + hook)
driver = once(driver, 'async function connect() {', r"""
function phase(label:string) {
  console.log('AUDIT-06',label);
  fs.appendFileSync(out+'/phases.log',new Date().toISOString()+' '+label+'\n');
}
async function connect() {
  phase('connect to packaged WebView');
""")
# Exercise Arabic input through the real UI. Preserve all the posted scenario's financial assertions.
command = between(posted, "  await command(page,'createInventoryItem'", '  const empty=await command')
form = between(editor, "  phase('catalog editor');", '  const itemId=await checkCard(2500);')
posted = once(posted, command, form)
# HybridFlow renders the current scene and its fixed header as siblings.
posted = once(posted,
    "    if(!await active.count()) await current.getByRole('button',{name:'رجوع',exact:true}).first().click();",
    """    const back=page.getByTestId('flow-fixed-header').getByRole('button',{name:'رجوع',exact:true});
    await expect(active.or(back).first()).toBeVisible({timeout:30000});
    if(!await active.isVisible()) {
      await expect(back).toHaveCount(1);
      await back.click();
    }""")
restart = "execFileSync('python3',['qa/audit06-native/device_start.py'],{stdio:'inherit',timeout:240000});"
posted = once(posted, restart, "adb('shell','am','start','-W','-n',pkg+'/.MainActivity');")
driver += posted
assert driver.count("adb('shell','am','start'") == 2
assert all(s not in driver for s in ['device_start.py', 'page.route(', 'addInitScript(', 'flutter attach'])
for path in ['android-restore/picker.py', 'android-positive/positive_picker.py', 'android-positive/save_button.py']:
    dest = Path('qa') / path
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(git('show', PICKER + ':' + str(dest)) + '\n')
Path('qa/catalog-native').mkdir(exist_ok=True)
Path('qa/catalog-native/verify.py').write_text(oracle)
Path('.catalog-device.ts').write_text(driver)
