    // Bind each live page to the same installed bytes. Do not serve or inject replacement assets.
    const root = 'assets/flutter_assets/assets/web/';
    const read = (file:string) => execFileSync('unzip',['-p','candidate/app-debug.apk',root+file],
                                              {maxBuffer:32*1024*1024});
    const hash = (data:Buffer) => createHash('sha256').update(data).digest('hex');
    const host = 'https://appassets.androidplatform.net/offline/flutter_assets/assets/web/';
    assert(page.url().startsWith(host));
    const src = await page.locator('script[type=module][src]').first().getAttribute('src',{timeout:30000});
    assert(src);
    const url = new URL(src,page.url());
    assert(url.href.startsWith(host));
    const file = url.href.slice(host.length).split('?')[0];
    assert(/^assets\/nasqo-hybrid-[\w.-]+\.js$/.test(file),file);
    const manifest = read('hybrid-manifest.json');
    assert.equal(hash(manifest),process.env.MANIFEST_SHA);
    const descriptors = JSON.parse(manifest.toString()).files;
    assert(read('index.html').toString().includes(file));
    const sha256 = hash(read(file));
    assert.equal(sha256,descriptors.find((f:{path:string}) => f.path === file).sha256);
    const pid = adb('shell','pidof',pkg);
    assert.match(pid,/^\d+$/);
    const proof = {pid,sdk,file,sha256,source:process.env.APK_SOURCE,apk:process.env.APK_SHA};
    fs.appendFileSync('device-evidence/bundles.jsonl',JSON.stringify(proof)+'\n');
    phase('verified packaged JS in process '+pid);
