  // QA-only prefix already checked CI, serial, a fresh workspace and WebView.
  assert(['30','36'].includes(sdk), 'Run on the API 30/36 acceptance matrix only');
  assert([adb('shell','getprop','ro.kernel.qemu'), adb('shell','getprop','ro.boot.qemu')].includes('1'),
    'Window-manager overrides are restricted to the CI emulator');
  const dimensions = [[320,720],[360,800],[412,915],[768,1024]] as const;
  const readDisplay = () => ({size:adb('shell','wm','size'), density:adb('shell','wm','density')});
  const original = readDisplay();
  const restoreSize = /Override size:\s*(\d+x\d+)/i.exec(original.size)?.[1] ?? 'reset';
  const restoreDensity = /Override density:\s*(\d+)/i.exec(original.density)?.[1] ?? 'reset';
  const failures:string[]=[];
  const samples:any[]=[];
  const report:any = {sdk,webview,source:process.env.APP_SHA,apkSha256:process.env.APK_SHA,original,
    capture:'adb exec-out screencap -p',samples,failures,errors,passed:false};
  const persist = () => fs.writeFileSync(out+'/dimensions.json', JSON.stringify(report,null,2));
  const capture = (width:number,where:string) => {
    const name='home-'+width+(where==='top'?'':'-'+where)+'.png';
    const png=execFileSync('adb',['exec-out','screencap','-p'],{timeout:30000,maxBuffer:32*1024*1024});
    fs.writeFileSync(out+'/'+name,png);
    return {name,png:png.subarray(0,8).toString('hex')==='89504e470d0a1a0a',
      width:png.readUInt32BE(16),height:png.readUInt32BE(20),bytes:png.length};
  };
  const geometry = async (bottom:boolean) => {
    await page.evaluate(async end => {
      const surface=document.querySelector<HTMLElement>('[data-testid="dashboard-screen"]')!.closest<HTMLElement>('.mobile-scroll')!;
      if(document.fonts) await document.fonts.ready;
      surface.scrollTop=end?surface.scrollHeight:0;
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    },bottom);
    return page.evaluate(() => {
      const home=document.querySelector<HTMLElement>('[data-testid="dashboard-screen"]')!;
      const scroller=home.closest<HTMLElement>('.mobile-scroll')!;
      const header=document.querySelector<HTMLElement>('[data-testid="flow-fixed-header"]')!;
      const nav=document.querySelector<HTMLElement>('[data-testid="home-bottom-nav"]')!;
      const footer=document.querySelector<HTMLElement>('[data-testid="flow-fixed-footer"]')!;
      const nodes=[document.documentElement,document.body,home,scroller,header,footer,nav,
        home.querySelector<HTMLElement>('.erp-home-heading')!,home.lastElementChild as HTMLElement,
        ...Array.from(home.querySelectorAll<HTMLElement>('.erp-home-card')),
        ...Array.from(nav.querySelectorAll<HTMLElement>('button'))];
      const boxes=nodes.map(node=>{
        const {top,bottom,left,right,width,height}=node.getBoundingClientRect();
        return {id:node.dataset.testid||node.tagName,top,bottom,left,right,width,height,
          clientWidth:node.clientWidth,scrollWidth:node.scrollWidth,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,
          direction:getComputedStyle(node).direction};
      });
      const [html,body,dashboard,scroll,head,foot,bar,title,tail,...controls]=boxes;
      return {innerWidth,innerHeight,dpr:devicePixelRatio,screenWidth:screen.width,
        visualWidth:window.visualViewport?.width,scale:window.visualViewport?.scale,scrollTop:scroller.scrollTop,
        dashboards:document.querySelectorAll('[data-testid="dashboard-screen"]').length,
        headings:home.querySelectorAll('.erp-home-heading').length,
        headers:document.querySelectorAll('[data-testid="flow-fixed-header"]').length,
        footers:document.querySelectorAll('[data-testid="home-bottom-nav"]').length,
        html,body,dashboard,scroll,head,foot,bar,title,tail,controls};
    });
  };
  persist();
  try {
    for(const [width,height] of dimensions){
      const size=(width*2)+'x'+(height*2);
      const sample:any={width,height,size,density:320};
      samples.push(sample);
      try {
        await browser.close().catch(()=>{});
        adb('shell','am','force-stop',pkg);
        adb('shell','wm','density','320');
        adb('shell','wm','size',size);
        sample.display=readDisplay();
        sample.start=adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
        ({browser,page}=await connect());
        page.on('pageerror',e=>errors.push(width+'px: '+e.message));
        await expectFreshHome(page);
        await page.waitForFunction(w=>window.innerWidth===w,width,{timeout:8000})
          .catch(error=>{sample.widthWait=String(error);});
        sample.top=await geometry(false);
        sample.topPng=capture(width,'top');
        sample.bottom=await geometry(true);
        sample.bottomPng=capture(width,'bottom');
      } catch(e) {
        failures.push(width+'px capture: '+String(e));
        try { sample.fallbackPng=capture(width,'failure'); } catch(captureError) { sample.captureError=String(captureError); }
      } finally { persist(); }
    }
  } finally {
    await browser.close().catch(()=>{});
    for(const args of [['am','force-stop',pkg],['wm','size',restoreSize],['wm','density',restoreDensity]]) {
      try { adb('shell',...args); } catch(e) { failures.push('Restore '+args.join(' ')+': '+String(e)); }
    }
    report.restored=readDisplay();
    persist();
  }
  // Defer all geometry decisions until every display has been captured and the original display restored.
  if(report.restored.size!==original.size || report.restored.density!==original.density) failures.push('Original wm values not restored');
  for(const s of samples) {
    const check=(ok:boolean,message:string)=>{if(!ok) failures.push(s.width+'px: '+message);};
    check(!s.widthWait,'WebView did not settle at requested innerWidth');
    for(const where of ['top','bottom']) {
      const g=s[where], shot=s[where+'Png'];
      check(shot?.png && shot.width===s.width*2 && shot.height===s.height*2,where+' native PNG dimensions');
      if(!g){check(false,where+' missing geometry');continue;}
      check(g.innerWidth===s.width && g.dpr===2 && Math.abs(g.visualWidth-s.width)<=1 && g.scale===1,where+' viewport dimensions or zoom');
      check(g.innerHeight>0 && g.innerHeight<=s.height+1,where+' viewport height');
      check([g.html,g.dashboard,g.bar].every(el=>el.direction==='rtl'),where+' incorrect RTL');
      check([g.dashboards,g.headings,g.headers,g.footers].every(n=>n===1),where+' duplicate or missing UI');
      for(const box of [g.html,g.body,g.dashboard,g.scroll,g.head,g.foot,g.bar,...g.controls]){
        check(box.width>0 && box.left>=-1 && box.right<=s.width+1 && box.scrollWidth<=box.clientWidth+1,where+' horizontal clipping '+box.id);
      }
      check(g.html.scrollHeight<=g.innerHeight+1 && g.body.scrollHeight<=g.innerHeight+1,where+' document overflow');
      check(g.head.top>=-1 && g.head.height>0 && g.foot.top>g.head.bottom && g.foot.bottom<=g.innerHeight+1 &&
        g.bar.height>=44 && Math.abs(g.bar.bottom-g.foot.bottom)<=1,where+' header/footer bounds');
      const cards=g.controls.filter(el=>!el.id.startsWith('home-nav-'));
      const buttons=g.controls.filter(el=>el.id.startsWith('home-nav-'));
      check(buttons.length===5 && buttons.every(b=>b.height>=44 && b.top>=0 && b.bottom<=g.innerHeight+1),where+' footer controls');
      for(const [prefix,count,min] of [['home-kpi-',4,108],['home-action-',5,44],['home-module-',8,44]] as const) {
        const group=cards.filter(c=>c.id.startsWith(prefix));
        check(group.length===count,where+' '+prefix+' count '+group.length);
        for(const card of group) check(card.height>=min && card.scrollHeight<=card.clientHeight+1,where+' card height '+card.id);
      }
      for(let i=0;i<cards.length;i++) for(let j=i+1;j<cards.length;j++) {
        const a=cards[i],b=cards[j];
        check(Math.min(a.right,b.right)-Math.max(a.left,b.left)<=1 || Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<=1,
          where+' overlapping cards '+a.id+' and '+b.id);
      }
    }
    if(s.top && s.bottom) {
      check(s.top.scrollTop<=1 && s.top.title.top>=s.top.head.bottom-1,'title hidden behind header');
      check(s.bottom.tail.bottom<=s.bottom.foot.top+1 && s.bottom.scrollTop+s.bottom.scroll.clientHeight>=s.bottom.scroll.scrollHeight-1,
        'final section inaccessible above navigation');
      check(Math.abs(s.bottom.foot.top-s.top.foot.top)<=1 && Math.abs(s.bottom.head.top-s.top.head.top)<=1,'fixed header/footer moved');
    }
  }
  report.passed=samples.length===dimensions.length && !errors.length && !failures.length;
  persist();
  console.log(JSON.stringify({sdk,widths:samples.map(s=>[s.width,s.top?.innerWidth,s.topPng?.width]),failures,errors,original,restored:report.restored}));
  assert.equal(report.passed,true,'See dimensions.json for real device geometry and restoration diagnostics');
} catch(e) {
  fs.writeFileSync(out+'/dimensions-error.txt',String(e));
  diagnostics();
  throw e;
} finally { await browser.close().catch(()=>{}); }
