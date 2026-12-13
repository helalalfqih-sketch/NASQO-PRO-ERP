import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const before = '768e7febf2e2e907103deeb8c94bcad1d70b1bbb';
const corrected = 'b8d0a4199b38fae8daaa3e3ad6116bc7c396fb1d';
const cssPath = 'src/prototype.css';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const from = sha => execFileSync('git', ['show', sha + ':' + cssPath], {encoding:'utf8', maxBuffer:4*1024*1024});
const a = from(before), b = from(corrected);
assert.equal(readFileSync(cssPath, 'utf8'), b, 'Exact corrected stylesheet must be present');
assert.equal(execFileSync('git',['rev-parse',before+':'+cssPath],{encoding:'utf8'}).trim(),'8f63cd63e5bf5d1d4e6a7096c61bd2eb5a27d699');
assert.equal(execFileSync('git',['rev-parse',corrected+':'+cssPath],{encoding:'utf8'}).trim(),'db4fbf850e32110bd7df0b7a17764b24e3f9646c');

const anchor='.erp-home-kpi > .exec-kpi-label { color: var(--home-muted); }';
const fix='\n/* Switch semantic surface and text together; preserve structural card motion.\n   A white-to-dark background tween temporarily made normal text unreadable. */\n.erp-home .erp-home-kpi { transition-property: border-color, border-radius, padding, box-shadow; }';
assert.equal(a.split(anchor).length,2);
assert.equal(a.replace(anchor,anchor+fix),b,'No unrelated stylesheet edits in the corrective commit');
const labels=['مبيعات اليوم','مشتريات اليوم','النقد المتاح','مستحقات العملاء'];
// Isolated representative DOM with the actual SmartHome KPI class hierarchy.
// The full mounted React/SQLite and Android matrices remain independent gates.
const html='<html data-theme="light" dir="rtl"><body><main class="erp-home"><section class="erp-home-kpis">'+labels.map(label=>'<button class="exec-kpi-card erp-home-card erp-home-kpi"><span class="exec-kpi-label">'+label+'</span><strong class="exec-kpi-value">0 <small>ريال</small></strong><small class="exec-kpi-meta">صافي المرتجعات</small></button>').join('')+'</section></main></body></html>';
const widths=[[320,700],[360,800],[393,852],[412,915],[427,952],[768,1024]];
const output='qa-evidence/audit02-theme-transition';
mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true});
const results=[];
try {
 for (const [kind,css] of [['before',a],['after',b]]) {
  for (const [width,height] of widths) for (const motion of ['no-preference','reduce']) {
   const page=await browser.newPage({viewport:{width,height},reducedMotion:motion});
   try {
    await page.setContent(html);
    await page.addStyleTag({content:css});
    const result=await page.evaluate(async()=>{
     const root=document.documentElement, cards=[...document.querySelectorAll('.erp-home-kpi')];
     if(cards.length!==4)throw Error('Missing four KPI cards');
     const luminance = s => {
      const rgb=s.match(/[\d.]+/g)?.map(Number);
      if(!rgb || rgb.length<3 || (rgb.length===4 && rgb[3]!==1))throw Error('Indeterminate opaque contrast: '+s);
      return rgb.slice(0,3).map(x=>x/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
     };
     const read=()=>cards.flatMap(card=>[...card.querySelectorAll('.exec-kpi-label,small')].map(el=>{
      const color=getComputedStyle(el).color, background=getComputedStyle(card).backgroundColor;
      const x=luminance(color),y=luminance(background);
      return {text:el.textContent,color,background,ratio:(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
     }));
     const flush=()=>cards.forEach(card=>{void getComputedStyle(card).backgroundColor});
     const active=()=>cards.flatMap(card=>card.getAnimations().filter(animation=>animation.transitionProperty==='background-color'));
     // Settle only the initial stylesheet injection; the tested switches below
     // are sampled before, during and after transition, never waited out.
     flush();active().forEach(x=>x.finish());flush();
     await new Promise(resolve=>requestAnimationFrame(resolve));
     flush();active().forEach(x=>x.finish());flush();
     const initial=read(), switches=[];
     for(const theme of ['dark','light']){
      root.classList.toggle('dark',theme==='dark');root.dataset.theme=theme;flush();
      const immediate=read(), animations=active(), intermediate=[];
      for(const ms of [16,40,80,120]){
       for(const animation of animations){animation.pause();animation.currentTime=ms}
       intermediate.push({ms,values:read()});
      }
      animations.forEach(x=>x.finish());flush();
      switches.push({theme,activeBackgroundTransitions:animations.length,immediate,intermediate,final:read(),transitionProperty:getComputedStyle(cards[0]).transitionProperty});
     }
     return {initial,switches};
    });
    for(const step of result.switches){
     const all=[...step.immediate,...step.intermediate.flatMap(x=>x.values),...step.final];
     assert.ok(all.length>=12);
     results.push({kind,width,height,motion,...step,minRatio:Math.min(...all.map(x=>x.ratio))});
    }
    if(width===768 && motion==='no-preference')await page.screenshot({path:output+'/'+kind+'-768-final.png'});
   } finally {await page.close()}
  }
 }
} finally {await browser.close()}
const oldRows=results.filter(x=>x.kind==='before'),newRows=results.filter(x=>x.kind==='after');
const countBad=rows=>rows.filter(x=>x.minRatio<4.5).length;
const report={sourceBefore:before,sourceAfter:corrected,cssBeforeSha256:hash(a),cssAfterSha256:hash(b),scope:'Real Chromium; exact repository CSS, representative SmartHome DOM; not mounted React or installed Android',before:{total:oldRows.length,failed:countBad(oldRows)},after:{total:newRows.length,failed:countBad(newRows)},results};
writeFileSync(output+'/theme-transition.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({before:report.before,after:report.after,afterMinRatio:Math.min(...newRows.map(x=>x.minRatio))}));
assert.equal(oldRows.length,24);assert.equal(newRows.length,24);
assert.ok(oldRows.some(x=>x.width===768 && x.motion==='no-preference' && x.theme==='dark' && x.minRatio<4.5 && x.activeBackgroundTransitions>0),'Reproduce original transient background failure');
assert.equal(countBad(newRows),0,'Every immediate/intermediate/final sampled text ratio must meet 4.5');
assert.ok(newRows.every(x=>x.activeBackgroundTransitions===0),'No background tween may separate KPI foreground from its semantic surface');
assert.ok(newRows.filter(x=>x.motion==='no-preference').every(x=>['border-color','border-radius','padding','box-shadow'].every(p=>x.transitionProperty.split(',').map(y=>y.trim()).includes(p))),'Preserve structural motion');
