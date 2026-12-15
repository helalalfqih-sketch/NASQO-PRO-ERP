import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { parse } from "acorn";
import { runWithBrandLoader } from "../../src/utils/brandLoaderBus";
import { backupSaveFeedback } from "../../src/utils/backupDialogFeedback";

// Additive diagnostic only. Original acceptance files remain unchanged.
const ledger = JSON.parse(readFileSync(new URL("./architecture-ledger.json", import.meta.url), "utf8"));
const shell = "src/Prototype.tsx";
const read = (path: string) => readFileSync(path, "utf8");
const git = (args: string[], options = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...options });
const show = (ref: string, path: string) => git(["show", ref + ":" + path]);
const current = read(shell);
const contracts = [
  {start: "function matchesUiShape(value: unknown, example: unknown): boolean {", end: "function useWorkspaceUiState<T>(slot: string, initial: T | (() => T)) {", path: "src/utils/uiStateShape.ts", module: "./utils/uiStateShape", symbols: ["matchesUiShape"], importLine: 'import { matchesUiShape } from "./utils/uiStateShape";'},
  {start: "function UnsavedFormPrompt({ guard }: { guard: ReturnType<typeof useUnsavedForm> }) {", end: "async function downloadFile(filename: string, content: string, mimeType: string): Promise<boolean> {", path: "src/components/UnsavedFormPrompt.tsx", module: "./components/UnsavedFormPrompt", symbols: ["UnsavedFormPrompt"], importLine: 'import { UnsavedFormPrompt } from "./components/UnsavedFormPrompt";'},
  {start: "function buildAccountBalanceMessage(", end: "export default function Prototype() {", path: "src/utils/accountPresentation.ts", module: "./utils/accountPresentation", symbols: ["buildAccountBalanceMessage", "categoryTitle"], importLine: 'import { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";'},
];
const helpers = Object.fromEntries(contracts.map(c => [c.path, read(c.path)]));
function reconstruct(moved: Record<string,string>) {
  let result = show(ledger.historicalBase, shell);
  for (const c of contracts) {
    const a = result.indexOf(c.start), b = result.indexOf(c.end);
    assert.ok(a >= 0 && b > a, "historical anchor: " + c.path);
    const original = (result.slice(a,b).trimEnd() + "\n").replace(/^function /gm,"export function ");
    assert.ok(moved[c.path].endsWith(original), "helper body mismatch: " + c.path);
    assert.equal(moved[c.path], show(ledger.extractionCommit,c.path), "helper full-byte mismatch: " + c.path);
    result = result.slice(0,a) + result.slice(b);
  }
  const anchor = 'import { useInvoiceViewport } from "./hooks/useInvoiceViewport";';
  assert.equal(result.split(anchor).length, 2);
  return result.replace(anchor, anchor + "\n" + [contracts[2].importLine, contracts[0].importLine, contracts[1].importLine].join("\n"));
}
function historicalReplay(): string {
  assert.equal(git(["rev-parse","HEAD"]).trim(),ledger.product,"exact immutable product");
  let expected = reconstruct(helpers);
  assert.equal(expected,show(ledger.extractionCommit,shell),"historical untouched shell exactness");
  assert.equal(expected,show(ledger.firstIntegratedExtraction,shell),"initial integrated extraction exactness");
  const dir = mkdtempSync(join(tmpdir(),"nasqo-arch-replay-"));
  try {
    mkdirSync(join(dir,"src"));
    const file = join(dir,shell);
    writeFileSync(file,expected);
    for (const row of ledger.rows) {
      git(["merge-base","--is-ancestor",row.commit,ledger.product]);
      assert.equal(git(["rev-parse",row.commit+"^1"]).trim(),row.parent,"actual first parent");
      assert.equal(expected,show(row.parent,shell),"unaccounted shell transition before "+row.commit);
      const patch = git(["diff","--no-ext-diff","--no-color","--binary","--no-renames",row.parent,row.commit,"--",shell]);
      assert.ok(patch.includes("diff --git a/"+shell+" b/"+shell), "missing exact patch "+row.commit);
      git(["apply","--no-index","--check","--whitespace=nowarn","-"],{cwd:dir,input:patch});
      git(["apply","--no-index","--whitespace=nowarn","-"],{cwd:dir,input:patch});
      expected=readFileSync(file,"utf8");
      assert.equal(expected,show(row.commit,shell),"patch reconstruction mismatch "+row.commit);
    }
    return expected;
  } finally {rmSync(dir,{recursive:true,force:true});}
}
function checkCurrentShell(candidate: string, expected: string) {
  assert.equal(candidate,expected,"unauthorized or unreviewed current shell change");
}
// The repository locks TypeScript 7's native compiler; do not assume the old
// compiler AST API. Use its locked tsx/esbuild transpiler and acorn parser.
function parsed(source: string) {
  const js=transformSync(source,{loader:"tsx",target:"es2022",format:"esm",jsx:"transform",
    jsxFactory:"React.createElement",jsxFragment:"React.Fragment",treeShaking:false,
    tsconfigRaw:{compilerOptions:{verbatimModuleSyntax:true,jsx:"react"}}}).code;
  return {js,ast:parse(js,{ecmaVersion:"latest",sourceType:"module"})};
}
function walkNodes(node: any, visit: (n:any)=>void) {
  if(!node||typeof node!=="object")return;
  if(typeof node.type==="string")visit(node);
  for(const value of Object.values(node)){
    if(Array.isArray(value)){for(const child of value)walkNodes(child,visit);}
    else if(value&&typeof value==="object")walkNodes(value,visit);
  }
}
function callers(source: string) {
  const {ast}=parsed(source);
  const names = new Set(contracts.flatMap(c=>c.symbols));
  const imports: Record<string,number> = {}, count: Record<string,number> = {};
  const bindings: string[] = [];
  const wanted = {matchesUiShape:2, UnsavedFormPrompt:5, buildAccountBalanceMessage:2, categoryTitle:7};
  const add = (r: Record<string,number>,name: string)=>{r[name]=(r[name]??0)+1;};
  function binding(n:any){
    if(!n)return;
    if(n.type==="Identifier"&&names.has(n.name))bindings.push(n.name);
    else if(n.type==="ObjectPattern")for(const p of n.properties)binding(p.value??p.argument);
    else if(n.type==="ArrayPattern")for(const p of n.elements)binding(p);
    else if(n.type==="RestElement")binding(n.argument);
    else if(n.type==="AssignmentPattern")binding(n.left);
  }
  walkNodes(ast,n=>{
    if(n.type==="ImportDeclaration")for(const e of n.specifiers){
      if(e.type!=="ImportSpecifier"||!names.has(e.local.name))continue;
      const c=contracts.find(c=>c.symbols.includes(e.local.name))!;
      assert.equal(n.source.value,c.module,"wrong canonical module");
      assert.equal(e.imported.name??e.imported.value,e.local.name,"alias substitution");
      add(imports,e.local.name);
    }
    if(n.type==="CallExpression"){
      if(n.callee.type==="Identifier"&&names.has(n.callee.name))add(count,n.callee.name);
      const callee=n.callee,first=n.arguments[0];
      if(callee.type==="MemberExpression"&&!callee.computed&&callee.object.type==="Identifier"&&callee.object.name==="React"&&callee.property.name==="createElement"&&first?.type==="Identifier"&&names.has(first.name))add(count,first.name);
    }
    if(["FunctionDeclaration","FunctionExpression","ArrowFunctionExpression","ClassDeclaration","ClassExpression"].includes(n.type)){
      binding(n.id);for(const p of n.params??[])binding(p);
    }
    if(n.type==="VariableDeclarator")binding(n.id);
    if(n.type==="CatchClause")binding(n.param);
  });
  for(const [name,expected] of Object.entries(wanted)){
    assert.equal(imports[name],1,"unique canonical import "+name);
    assert.equal(count[name],expected,"active caller count "+name);
  }
  assert.deepEqual(bindings,[],"re-inlined or shadowed helper binding");
}
let replay: string | undefined;
const expectedShell=()=>replay??(replay=historicalReplay());
test("ARCH proposal: original extraction-era transformation and current helper bodies are exact",()=>{
  assert.equal(reconstruct(helpers),show(ledger.extractionCommit,shell));
});
test("ARCH proposal: each explicit historical shell delta replays to current source (approval still pending)",()=>{
  checkCurrentShell(current,expectedShell());
  assert.equal(ledger.status,"PROPOSED_NOT_INDEPENDENTLY_APPROVED");
});
test("ARCH proposal: all four canonical imports and actual call/JSX sites remain active",()=>callers(current));
test("ARCH negative control: helper modification fails historical proof",()=>{
  const bad={...helpers,"src/utils/uiStateShape.ts":helpers["src/utils/uiStateShape.ts"].replace("export function matchesUiShape","export function tamperedShape")};
  assert.notEqual(bad["src/utils/uiStateShape.ts"],helpers["src/utils/uiStateShape.ts"]);
  assert.throws(()=>reconstruct(bad),/helper body mismatch/);
});
test("ARCH negative control: bypassed active persisted-state validation and re-inlining fail",()=>{
  const bad=current.replace("matchesUiShape(value, sample)","true");
  assert.notEqual(bad,current);
  assert.throws(()=>callers(bad),/active caller count/);
  assert.throws(()=>checkCurrentShell(bad,expectedShell()),/unauthorized or unreviewed/);
  assert.throws(()=>callers(current+"\nfunction matchesUiShape(){return true;}\n"),/re-inlined or shadowed|already been declared|already declared/);
});
test("ARCH negative control: prohibited sale-price change cannot pass exact replay",()=>{
  const bad=current.replace("const baseSale = item.sellingPrice ?? 0;","const baseSale = item.sellingPrice ?? 1;");
  assert.notEqual(bad,current);
  // It still has all four helper callers: continuity alone is insufficient.
  callers(bad);
  assert.throws(()=>checkCurrentShell(bad,expectedShell()),/unauthorized or unreviewed/);
});

// Execute the actual production arrow functions with controlled boundary responses.
// No live provider, secrets, network, or customer data. Use the real loader helper.
function extracted(source: string, name: string, kind: "callback"|"property") {
  const {js,ast}=parsed(source);
  const hits: string[]=[];
  walkNodes(ast,n=>{
    if(kind==="callback"&&n.type==="VariableDeclarator"&&n.id.type==="Identifier"&&n.id.name===name&&n.init?.type==="CallExpression"){
      const arg=n.init.arguments[0];
      if(arg?.type==="ArrowFunctionExpression")hits.push(js.slice(arg.start,arg.end));
    }
    if(kind==="property"&&n.type==="Property"&&(n.key.name??n.key.value)===name&&n.value.type==="ArrowFunctionExpression"){
      const actual=js.slice(n.value.start,n.value.end);
      if(actual.includes("hybridBridge.invoke"))hits.push(actual);
    }
  });
  assert.equal(hits.length,1,"unique actual production function "+name);
  return hits[0];
}
function bind(source: string, bindings: Record<string,unknown>): (...args:any[])=>Promise<any> {
  return Function(...Object.keys(bindings),"return ("+source+");")(...Object.values(bindings));
}
function localHarness(native: boolean, provider: ()=>Promise<unknown>) {
  const seen: string[]=[];
  const adapter=bind(extracted(read("src/hybrid/presentationAdapter.tsx"),"exportLocalBackup","property"),{
    hybridBridge:{invoke:async(action:string,payload:any)=>{
      assert.equal(action,"backupWorkspace");
      assert.equal(payload.workspaceId,"local-erp-workspace");
      seen.push("native:"+payload.target);
      return provider();
    }}
  });
  const run=bind(extracted(current,"saveLocalNamedBackup","callback"),{
    runWithLoader:runWithBrandLoader,
    hybrid:{isHybrid:native,exportLocalBackup:adapter},
    recordLastBackupNow:()=>{seen.push("timestamp");return "2026-12-13T00:00:00Z";},
    setLastBackupIso:()=>seen.push("set-timestamp"),
    buildLocalBackupDownloadName:(name:string)=>name+".json",
    buildBackupJsonString:async()=>"{\"synthetic\":true}",
    downloadFile:async(name:string,body:string,mime:string)=>{assert.equal(name,"QA.json");assert.equal(body,'{"synthetic":true}');assert.equal(mime,"application/json;charset=utf-8");seen.push("browser-request");return provider();},
    showToast:(message:string)=>seen.push("notice:"+message),
  });
  return {run,seen};
}
test("backup provider proposal: actual Web local callback waits then requests download without durable success",async()=>{
  let resolve!: (v:unknown)=>void;
  const pending=new Promise(done=>{resolve=done;});
  let enter!: ()=>void;
  const entered=new Promise<void>(done=>{enter=done;});
  const h=localHarness(false,()=>{enter();return pending;});
  const result=h.run("QA");
  await entered;
  assert.deepEqual(h.seen,["browser-request"]);
  resolve(true);
  assert.equal(await result,"requested");
  assert.equal(backupSaveFeedback("requested","local").success,false);
  assert.equal(h.seen.includes("timestamp"),false);
  assert.ok(h.seen.some(x=>x.includes("طُلب تنزيل")));
});
test("backup provider proposal: actual ordinary and protected native paths require true saved acknowledgment",async()=>{
  for(const advanced of [false,true]){
    let resolve!: (v:unknown)=>void;
    const pending=new Promise(done=>{resolve=done;});
    let enter!: ()=>void;
    const entered=new Promise<void>(done=>{enter=done;});
    const h=localHarness(true,()=>{enter();return pending;});
    const result=h.run("QA",advanced);
    await entered;
    assert.deepEqual(h.seen,[advanced?"native:local-prompt":"native:local"]);
    resolve({saved:true});
    assert.equal(await result,"saved");
    assert.deepEqual(h.seen,[advanced?"native:local-prompt":"native:local","timestamp","set-timestamp"]);
  }
});
test("backup provider proposal: actual native false ACK remains cancellation, no save timestamp",async()=>{
  const h=localHarness(true,async()=>({saved:false}));
  assert.equal(await h.run("QA",true),"cancelled");
  assert.deepEqual(h.seen,["native:local-prompt"]);
});
test("backup provider proposal: actual rejected native/Web provider never reports success or changes save timestamp",async()=>{
  for(const native of [true,false]){
    const h=localHarness(native,async()=>{throw Error("synthetic provider failure");});
    await assert.rejects(()=>h.run("QA"),/synthetic provider failure/);
    assert.equal(h.seen.includes("timestamp"),false);
    assert.equal(h.seen.some(x=>x.startsWith("notice:")),false);
  }
});
test("backup provider negative control: malformed native ACK cannot become confirmed success (classification limitation retained)",async()=>{
  for(const response of [{}, {saved:null}, {saved:"true"}, {saved:1}]){
    const h=localHarness(true,async()=>response);
    const result=await h.run("QA");
    // Current boolean adapter maps all non-true values to cancellation. This
    // is not evidence of explicit user cancellation; reviewer must decide.
    assert.equal(result,"cancelled");
    assert.equal(backupSaveFeedback(result,"local").success,false);
    assert.deepEqual(h.seen,["native:local"]);
  }
});
test("backup feedback negative controls: only exact saved acknowledgment is positive",()=>{
  for(const target of ["local","cloud"] as const){
    assert.equal(backupSaveFeedback("saved",target).success,true);
    assert.equal(backupSaveFeedback("saved",target).close,true);
    for(const result of [undefined,null,false,true,{}, {saved:true},"failed","cancelled","requested"]){
      const actual=backupSaveFeedback(result,target);
      assert.equal(actual.success,false);
      if(result!=="requested"||target==="cloud")assert.equal(actual.close,false);
    }
  }
});
