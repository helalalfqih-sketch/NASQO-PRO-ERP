import {test,expect} from '@playwright/test';
import {writeFileSync} from 'node:fs';
test('native browser media preflight for original Hybrid fixture profile',async({page},info)=>{
 await page.goto('/tests/hybrid-back-fixture.html');
 const observed=await page.evaluate(()=>({width:innerWidth,height:innerHeight,locale:navigator.language,dark:matchMedia('(prefers-color-scheme: dark)').matches,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches}));
 writeFileSync(info.outputPath('hybrid-media.json'),JSON.stringify(observed,null,2));
 await page.screenshot({path:info.outputPath('hybrid-media.png')});
 expect(observed).toEqual({width:427,height:952,locale:'ar-YE',dark:true,reduce:true});
});