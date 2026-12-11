"""Choose a real Android document and verify the Flutter dialog before dismissal."""
import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

name, kind = sys.argv[1:]
out = Path('home-android-evidence')
def adb(*args):
    return subprocess.check_output(['adb', *args], timeout=20).decode(errors='replace')


def tree():
    adb('shell', 'uiautomator', 'dump', '/data/local/tmp/qa-restore-window.xml')
    data = adb('exec-out', 'cat', '/data/local/tmp/qa-restore-window.xml')
    (out / ('last-' + name + '.xml')).write_text(data)
    return data, ET.fromstring(data)


def labels(n):
    return [n.get('text', ''), n.get('content-desc', '')]


def tap(n, parents, clickable=True):
    target = n
    if clickable:
        current = n
        while current in parents:
            parent = parents[current]
            if current.get('clickable') == 'true' or parent.get('class') in (
                    'android.widget.ListView', 'androidx.recyclerview.widget.RecyclerView'):
                target = current
                break
            current = parent
    left, top, right, bottom = map(int, re.findall(r'-?\d+', target.get('bounds')))
    assert right > left and bottom > top
    adb('shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))


def wait(select, limit):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        try:
            data, root = tree()
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            time.sleep(.3)
            continue
        result = select(data, root, {n: p for p in root.iter() for n in p})
        if result:
            return result
        time.sleep(.3)
    raise AssertionError(f'{name}: expected screen missing; see last window dump')


last_action = ''
action_time = 0.0
file_tapped = False
query_submitted = False
focus_steps = 0
def select_file(data, root, parents):
    global last_action, action_time, file_tapped
    nodes = [n for n in root.iter('node') if 'documentsui' in n.get('package', '')]
    if not nodes:
        return file_tapped and any(n.get('package') == 'com.indexesstore.nasqo_pro_erp' for n in root.iter('node'))
    def click(node, action):
        global last_action, action_time
        # An animation or provider refresh can consume a tap. Trust the next
        # observed window and retry only an action that is still on screen.
        if last_action != action or time.monotonic() - action_time > 2.5:
            (out / (action + '-' + name + '.xml')).write_text(data)
            print('DocumentsUI:', name, action, node.get('bounds'), flush=True)
            tap(node, parents)
            last_action, action_time = action, time.monotonic()

    # The virtual Downloads root on Android 11 can omit files pushed to the
    # shared directory. Navigate the external storage provider's actual path.
    drawer = next((n for n in nodes if n.get('resource-id','').endswith(':id/roots_list') and
                   any('Open from' in labels(v) for v in nodes)), None)
    if drawer is not None:
        model = adb('shell', 'getprop', 'ro.product.model').strip()
        internal = next((n for n in drawer.iter('node') if any(
            s and (s == model or 'sdk_gphone' in s.lower() or s.lower() in ('internal storage','internal shared storage'))
            for s in labels(n))), None)
        if internal is not None:
            click(internal, 'select-storage')
        return False

    if file_tapped:
        confirm = next((n for n in nodes if n.get('enabled') == 'true' and any(
            x.strip().lower() in ('open','فتح') for x in labels(n))), None)
        if confirm is not None:
            click(confirm, 'confirm-document')
            return False
    global query_submitted, focus_steps
    physical_root = any(n.get('resource-id','').endswith(':id/breadcrumb_text') and
                        any('sdk_gphone' in s.lower() for s in labels(n)) for n in nodes)
    search_box = next((n for n in nodes if n.get('class') == 'android.widget.EditText'), None)
    if not query_submitted and search_box is not None:
        adb('shell', 'input', 'text', name)
        adb('shell', 'input', 'keyevent', 'KEYCODE_ENTER')
        query_submitted = True
        print('DocumentsUI: submitted exact basename', name, flush=True)
        return False
    if not query_submitted and physical_root:
        search = next((n for n in nodes if n.get('resource-id','').endswith(':id/option_menu_search') or
                       n.get('content-desc') == 'Search'), None)
        if search is not None:
            click(search, 'search-files')
        return False
    if not query_submitted:
        if last_action == 'select-storage':
            return False
        navigation = next((n for n in nodes if any(s.lower() in (
            'show roots','open navigation drawer','عرض الجذور') for s in labels(n))), None)
        if navigation is not None:
            click(navigation, 'open-roots')
        return False

    roots = [n for n in nodes if n.get('resource-id','').endswith(':id/item_root')]
    def matching_title(row):
        return next((n for n in row.iter('node') if n.get('resource-id') == 'android:id/title'
                     and n.get('text') == name), None)
    matches = [n for n in roots if matching_title(n) is not None and n.get('enabled') == 'true']
    if len(matches) != 1:
        return False
    selected = matches[0]
    if selected.get('focused') == 'true' and selected.get('focusable') == 'true':
        (out / ('focus-' + name + '-' + name + '.xml')).write_text(data)
        adb('shell', 'input', 'keyevent', 'KEYCODE_DPAD_CENTER')
        file_tapped = True
        time.sleep(.8)
        return False
    title = matching_title(selected)
    xy = list(map(int, re.findall(r'-?\d+', title.get('bounds',''))))
    if not file_tapped and len(xy)==4 and xy[2]>xy[0] and xy[3]>xy[1]:
        (out / ('activation-' + name + '.xml')).write_text(data)
        # The sole exact-name search hit is fully on-screen, unlike the clipped
        # title below the folders in Android 11's storage root.
        tap(title, parents, clickable=False)
        file_tapped = True
        time.sleep(.8)
        return False
    if focus_steps >= 35:
        raise AssertionError('The exact-name search hit did not activate: ' + name)
    focused = [n.get('resource-id') or n.get('class') for n in nodes if n.get('focused') == 'true']
    print('DocumentsUI focus', name, focus_steps, focused, flush=True)
    adb('shell','input','keyevent','KEYCODE_DPAD_DOWN' if focus_steps % 5 == 0 else 'KEYCODE_TAB')
    focus_steps += 1
    return False


def verify(data, root, parents):
    nodes = [n for n in root.iter('node') if n.get('package') == 'com.indexesstore.nasqo_pro_erp']
    visible = '\n'.join(v for n in nodes for v in labels(n))
    wanted = ['سعر الصرف في النسخة الاحتياطية غير صالح', 'دون تعديل البيانات'] if kind == 'reject' else ['استعادة قاعدة بيانات NASQO Android', name]
    if not all(s in visible for s in wanted):
        return False
    wanted_button = 'موافق' if kind == 'reject' else 'إلغاء'
    btn = next((n for n in nodes if any(wanted_button == s.strip() for s in labels(n))), None)
    if btn is None:
        return False
    (out / ('dialog-' + name + '.xml')).write_text(data)
    (out / ('dialog-' + name + '.json')).write_text(json.dumps({'filename':name, 'expected':wanted, 'action':wanted_button}, ensure_ascii=False))
    tap(btn, parents)
    return True


if __name__ == '__main__':
    wait(select_file, 210)
    wait(verify, 65)
