  const product = 'QA Android catalog';
  const ev = 'device-evidence';
  async function checkCard(price:number) {
    const state = await command(page,'getSnapshot',{workspaceId});
    assert.equal(state.capabilities.localCatalogPurchasePrice,true);
    assert.equal(state.inventory.length,1);
    const row = state.inventory[0];
    assert.equal(row.name,product);
    assert.equal(row.defaultPurchasePrice,price);
    assert.equal(row.sellingPrice,3500);
    assert.equal(row.quantity,0);
    assert.equal(row.avgCost,0);
    assert.equal(state.ledger.length,0);
    return row.id;
  }
  function verify(stage:string, source:string) {
    execFileSync('python3',['qa/catalog-restore/verify.py',stage,source],{stdio:'inherit',timeout:40000});
  }
  async function restart(stage:string) {
    const oldPid=adb('shell','pidof',pkg);
    await browser.close();
    const image=capture(stage);
    verify(stage,image.dir);
    execFileSync('python3',['qa/audit06-five/device_start.py'],{stdio:'inherit',timeout:240000});
    ({browser,page}=await connect());
    const pid=adb('shell','pidof',pkg);
    assert(oldPid && pid && pid!==oldPid);
    await expectFreshHome(page);
    assert.equal(await checkCard(2500),itemId);
    phase(stage+' cold restart verified');
  }
  phase('catalog editor');
  await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
  await page.getByRole('complementary',{name:'قائمة نسقو'}).getByRole('button',{name:'ملف الأصناف',exact:true}).click();
  await page.getByRole('button',{name:'إضافة أول صنف',exact:true}).click();
  const form=page.getByTestId('catalog-form-card');
  await form.getByTestId('catalog-item-name').fill(product);
  await form.getByTestId('catalog-item-sku').fill('QA303');
  await form.getByTestId('catalog-item-unit1').fill('حبة');
  await expect(form.getByTestId('catalog-item-cost')).not.toBeEditable();
  await form.getByTestId('catalog-item-purchase-default').fill('٢٥٠٠');
  await form.getByTestId('catalog-item-price1').fill('3500');
  await form.getByTestId('catalog-item-price1').blur();
  await page.screenshot({path:ev+'/catalog.png'});
  await form.getByTestId('catalog-save-btn').click();
  await expect(form).toHaveCount(0,{timeout:30000});
  const itemId=await checkCard(2500);
  await restart('source');
  phase('price change for destination safety proof');
  await command(page,'updateInventoryItem',{workspaceId,itemId,updates:{defaultPurchasePrice:2600}});
  assert.equal(await checkCard(2600),itemId);
  const name='qa-small.sqlite';
  const target=(sdk==='30'?'/sdcard/':'/sdcard/Download/')+name;
  adb('push',name,target);
  adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+target);
  fs.mkdirSync('home-android-evidence',{recursive:true});
  await page.getByTestId('home-nav-profile').click();
  await page.getByTestId('settings-tab-database').click();
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  phase('trigger restore in the operational React settings');
  const before=await page.evaluate(()=>performance.timeOrigin);
  await page.getByTestId('settings-restore-backup-btn').click();
  const {execFile}=await import('node:child_process');
  await new Promise<void>((resolve,reject)=>{
    const proc=execFile('python3',['qa/android-positive/positive_picker.py',name,'apply'],{timeout:420000},
      err=>err?reject(err):resolve());
    proc.stdout?.pipe(process.stdout);
    proc.stderr?.pipe(process.stderr);
  });
  await page.waitForFunction(start=>performance.timeOrigin!==start,before,{timeout:45000});
  await expectFreshHome(page);
  await expect(page.getByText(/انتهت مهلة انتظار|تعذّر التحديث/)).toHaveCount(0);
  assert.equal(await checkCard(2500),itemId);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:ev+'/home-restored.png'});
  const safe=JSON.parse(fs.readFileSync('home-android-evidence/safety-name-'+name+'.json','utf8'));
  assert.match(safe,/^nasqo-before-restore-\d+\.back$/);
  const files=adb('shell','find','/storage/emulated/0','-maxdepth','3','-type','f','-name',safe,'2>/dev/null','||','true').split('\n');
  assert.equal(files.length,1);
  assert(files[0].endsWith('/'+safe));
  adb('pull',files[0],'safety.back');
  verify('safety','safety.back');
  await restart('restored');
  await page.screenshot({path:ev+'/home-restarted.png'});
  fs.writeFileSync(ev+'/result.json',JSON.stringify({sdk,itemId,sha:process.env.GITHUB_SHA,errors,restored:true}));
  phase('catalog SQLite, restore and protected destination verified');
} catch(error){
  diagnostics();
  try { console.error((await page.locator('body').innerText({timeout:4000})).slice(0,1000)); } catch {}
  throw error;
} finally { await browser.close(); }
