import {test, expect, type Page} from '@playwright/test';

test.use({channel:'chrome', hasTouch:true, deviceScaleFactor:1, viewport:{width:1100,height:1100}});
const active=(p:Page)=>p.getByTestId('flow-current');
const stack=(p:Page)=>p.getByTestId('flow-stack');
const heading=(p:Page)=>active(p).getByRole('heading');
async function open(p:Page){
  await p.goto('/tests/runtime-fixture.html?fixture=flow');
  await expect(heading(p)).toHaveText('Flow root');
  await expect(active(p)).toHaveCount(1);
  expect(await p.evaluate(()=>navigator.maxTouchPoints)).toBeGreaterThan(0);
}
async function level2(p:Page){
  await active(p).getByRole('button',{name:'Push level 2',exact:true}).click();
  await expect(heading(p)).toHaveText('Screen stacking works');
  await expect(active(p)).toHaveCount(1);
  // Wait for the actual screen transition to finish, not a fixed sleep.
  await expect.poll(()=>active(p).evaluate(el=>Math.abs(el.getBoundingClientRect().left-el.closest('[data-testid="flow-stack"]')!.getBoundingClientRect().left))).toBeLessThan(2);
}
async function edge(p:Page,direction:'ltr'|'rtl',cancel=false){
  // Direction is a fixture configuration, never a modification of the gesture handler.
  await stack(p).evaluate((el,d)=>el.setAttribute('dir',d),direction);
  expect(await stack(p).evaluate(el=>getComputedStyle(el).direction)).toBe(direction);
  const b=await stack(p).boundingBox();
  if(!b)throw new Error('Missing real FlowStack bounds');
  const start={x:Math.round(direction==='ltr'?b.x+10:b.x+b.width-10),y:Math.round(b.y+b.height*0.52)};
  expect(await p.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest('[data-testid="flow-current"]'),start)).toBe(true);
  const cdp=await p.context().newCDPSession(p);
  await p.evaluate(()=>{
    const w=window as any;w.__v81TouchEvents=[];
    for(const type of ['pointerdown','pointerup','pointercancel']) document.addEventListener(type,e=>{
      const v=e as PointerEvent;w.__v81TouchEvents.push({type,trusted:v.isTrusted,pointerType:v.pointerType});
    },{capture:true,passive:true});
  });
  try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:1}]});
    for(let i=1;i<=8;i++){
      const x=start.x+(direction==='ltr'?1:-1)*Math.round(144*i/8);
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:start.y,id:1}]});
    }
    // Require visible swipe preview before completing or cancelling.
    await expect.poll(()=>active(p).evaluate(el=>Math.abs(el.getBoundingClientRect().left-el.closest('[data-testid="flow-stack"]')!.getBoundingClientRect().left))).toBeGreaterThan(28);
    await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
    const observed=await p.evaluate(()=>(window as any).__v81TouchEvents);
    expect(observed.some((e:any)=>e.trusted&&e.pointerType==='touch'&&e.type==='pointerdown')).toBe(true);
    expect(observed.some((e:any)=>e.trusted&&e.pointerType==='touch'&&e.type===(cancel?'pointercancel':'pointerup'))).toBe(true);
  }finally{await cdp.detach();}
}
test('mixed mouse touch and keyboard activate real FlowStack controls once',async({page})=>{
  await open(page);
  await level2(page);
  await active(page).getByRole('button',{name:'Push level 3',exact:true}).tap();
  await expect(heading(page)).toHaveText('Nested view level 3');
  const next=active(page).getByRole('button',{name:'Push level 4',exact:true});
  await next.focus();
  await expect(next).toBeFocused();
  await next.press('Enter');
  await expect(heading(page)).toHaveText('Nested view level 4');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(heading(page)).toHaveText('Nested view level 3');
  await expect(active(page)).toHaveCount(1);
});
for(const dir of ['ltr','rtl'] as const){
  test(dir+' trusted edge swipe returns to the previous active screen',async({page})=>{
    await open(page);await level2(page);
    await edge(page,dir);
    await expect(heading(page)).toHaveText('Flow root');
    await expect(active(page)).toHaveCount(1);
  });
}
test('cancelled touch edge drag cannot navigate back; next valid swipe works',async({page})=>{
  await open(page);await level2(page);
  await edge(page,'ltr',true);
  await expect(heading(page)).toHaveText('Screen stacking works');
  await expect.poll(()=>active(page).evaluate(el=>Math.abs(el.getBoundingClientRect().left-el.closest('[data-testid="flow-stack"]')!.getBoundingClientRect().left))).toBeLessThan(2);
  await edge(page,'ltr');
  await expect(heading(page)).toHaveText('Flow root');
});
test('post-drag click is rejected while a subsequent ordinary mouse click succeeds',async({page})=>{
  await open(page);await level2(page);
  const button=active(page).getByRole('button',{name:'Push level 3',exact:true});
  const b=await button.boundingBox();if(!b)throw new Error('Missing nested button');
  expect(b.width).toBeGreaterThan(24);
  const x=b.x+b.width/2,y=b.y+b.height/2;
  await page.evaluate(()=>{
    const w=window as any;w.__v81Clicks=[];
    document.addEventListener('click',e=>{
      if(e.isTrusted)w.__v81Clicks.push({detail:e.detail,text:(e.target as Element)?.textContent});
    },{capture:true,passive:true});
  });
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+10,y,{steps:3});await page.mouse.move(x,y,{steps:3});
  await page.mouse.up();
  expect(await page.evaluate(()=>(window as any).__v81Clicks.some((v:any)=>v.detail>0&&String(v.text).includes('Push level 3')))).toBe(true);
  await expect(heading(page)).toHaveText('Screen stacking works');
  await button.click();
  await expect(heading(page)).toHaveText('Nested view level 3');
});
