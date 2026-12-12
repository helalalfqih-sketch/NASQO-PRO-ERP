import { defineConfig } from '@playwright/test';
import base from './playwright.config';
export default defineConfig({...base,
  testMatch:'**/ui-427-acceptance.spec.ts',
  workers:1,retries:0,fullyParallel:false,
  outputDir:process.env.QA_OUT+'/web-artifacts',
  use:{...base.use,launchOptions:{...base.use?.launchOptions,args:['--force-prefers-reduced-motion']},viewport:{width:427,height:952},locale:'ar-YE',colorScheme:'dark',reducedMotion:'reduce',timezoneId:'Asia/Aden',screenshot:'only-on-failure',trace:'retain-on-failure'}
});
