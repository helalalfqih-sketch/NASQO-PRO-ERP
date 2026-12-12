import { defineConfig } from '@playwright/test';
import base from './tests/playwright.hybrid-back.config';
export default defineConfig({...base,testDir:'./tests',
 testMatch:/hybrid-(back-resume|ui427-media-probe)\.spec\.ts/,retries:0,workers:1,
 outputDir:process.env.QA_OUT+'/hybrid-artifacts',
 use:{...base.use,viewport:{width:427,height:952},locale:'ar-YE',colorScheme:'dark',reducedMotion:'reduce',timezoneId:'Asia/Aden',deviceScaleFactor:1,launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,args:['--force-prefers-reduced-motion']},video:'off',trace:'retain-on-failure'}
});
