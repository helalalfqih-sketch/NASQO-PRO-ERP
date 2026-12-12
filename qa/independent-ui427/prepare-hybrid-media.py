from pathlib import Path
import difflib, hashlib, os
p = Path('tests/hybrid-back-resume.spec.ts')
original = p.read_text()
anchor = "  await page.goto(\"/tests/hybrid-back-fixture.html\");"
insertion = "  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});\n  await page.goto(\"/tests/hybrid-back-fixture.html\");\n  const observedMedia = await page.evaluate(()=>({width:innerWidth,height:innerHeight,locale:navigator.language,dark:matchMedia('(prefers-color-scheme: dark)').matches,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches}));\n  console.log('QA427-MEDIA',JSON.stringify(observedMedia));\n  expect(observedMedia).toEqual({width:427,height:952,locale:'ar-YE',dark:true,reduce:true});"
assert original.count(anchor)==1
copy=original.replace(anchor,insertion)
assert copy.replace(insertion,anchor,1)==original
Path('tests/hybrid-back-resume-ui427.spec.ts').write_text(copy)
out=Path(os.environ['QA_OUT'])
(out/'original-test.sha256').write_text(hashlib.sha256(p.read_bytes()).hexdigest()+'\n')
(out/'preflight-only.diff').write_text(''.join(difflib.unified_diff(original.splitlines(True),copy.splitlines(True),'original','isolated-media-verified-copy')))
