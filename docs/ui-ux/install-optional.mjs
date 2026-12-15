#!/usr/bin/env node
// Developer-only, pinned upstream skill installation. No upstream code execution.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const projectRoot=path.resolve(here,'../..');
let root=projectRoot;
const lock=JSON.parse(fs.readFileSync(path.join(here,'source-lock.json'),'utf8'));
const selected=process.argv[2]||'--list';
if(selected==='--list'){
  for(const [id,p] of Object.entries(lock.optional)) console.log(id+' '+p.commit+' '+p.destination);
  process.exit(0);
}
const validationOnly=process.argv[3]==='--validate-only';
if(!validationOnly && process.argv[3]!=='--reviewed') throw Error('Review the pinned source, license and assets first; rerun with --reviewed.');
const ids=selected==='--all'?Object.keys(lock.optional):[selected];
function inside(base,relative){
  const resolved=path.resolve(base,relative);
  if(!resolved.startsWith(base+path.sep))throw Error('Unsafe path: '+relative);
  return resolved;
}
function safeAncestors(base,target){
  const relative=path.relative(base,target);
  let current=base;
  for(const part of relative.split(path.sep)){
    current=path.join(current,part);
    try{const s=fs.lstatSync(current);if(s.isSymbolicLink()||!s.isDirectory())throw Error('Unsafe directory: '+current);}
    catch(e){if(e.code!=='ENOENT')throw e;fs.mkdirSync(current);}
  }
}
function inspect(p){
  const s=fs.lstatSync(p);
  if(s.isSymbolicLink()||(!s.isFile()&&!s.isDirectory()))throw Error('Unsupported file: '+p);
  if(s.isDirectory())for(const n of fs.readdirSync(p))inspect(path.join(p,n));
  else if(path.basename(p).toLowerCase()==='hooks.json')throw Error('Automatic hook configuration is not allowed.');
}
function install(id){
  const pack=lock.optional[id];
  if(!pack)throw Error('Unknown optional pack: '+id);
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(pack.repository)||!(/^[a-f0-9]{40}$/.test(pack.commit))||!(/^[a-z0-9-]+$/.test(pack.name)))throw Error('Invalid source pin');
  const destinationRoot=inside(root,pack.destination);
  safeAncestors(root,destinationRoot);
  const destination=inside(destinationRoot,pack.name);
  if(fs.existsSync(destination))throw Error('Refusing to overwrite an existing skill: '+destination);
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'indexes-ui-skill-'));
  let stage;
  try{
    const empty=path.join(temp,'empty-config');fs.writeFileSync(empty,'');
    const hooks=path.join(temp,'no-hooks');fs.mkdirSync(hooks);
    const repo=path.join(temp,'repo');fs.mkdirSync(repo);
    const env={PATH:process.env.PATH||'',HOME:temp,USERPROFILE:temp,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:empty,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'0',GIT_NO_REPLACE_OBJECTS:'1'};
    const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+hooks,'-c','protocol.file.allow=never','-c','protocol.ext.allow=never','-c','credential.helper=','-C',repo,...args],{env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:240000}).trim();
    git('init','--quiet');
    git('remote','add','origin','https://github.com/'+pack.repository+'.git');
    git('fetch','--depth=1','--no-tags','origin',pack.commit);
    if(git('rev-parse','FETCH_HEAD')!==pack.commit)throw Error('Pinned revision mismatch');
    git('checkout','--detach','--quiet','--no-recurse-submodules',pack.commit);
    const src=inside(repo,pack.path);
    inspect(src);
    const skill=path.join(src,'SKILL.md');
    if(!fs.statSync(skill).isFile())throw Error('SKILL.md missing');
    stage=fs.mkdtempSync(path.join(destinationRoot,'.ui-ux-stage-'));
    const staged=path.join(stage,pack.name);
    fs.cpSync(src,staged,{recursive:true,force:false,errorOnExist:true});
    for(const rel of pack.licenseFiles){
      const source=inside(repo,rel);inspect(source);
      fs.copyFileSync(source,path.join(staged,'UPSTREAM-'+path.basename(rel)),fs.constants.COPYFILE_EXCL);
    }
    const installedSkill=path.join(staged,'SKILL.md');
    const original=fs.readFileSync(installedSkill,'utf8');
    const fm=original.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if(!fm)throw Error('Missing skill front matter');
    const hookIndex=fm[1].search(/^hooks\s*:/m);
    let patch='none';
    if(hookIndex>=0){
      if(id!=='taste'||!fm[1].slice(hookIndex).split(/\r?\n/).slice(1).every(line=>!line.trim()||/^[ \t]/.test(line)))throw Error('Unexpected automatic hooks; manual review required');
      fs.writeFileSync(installedSkill,'---\n'+fm[1].slice(0,hookIndex).trimEnd()+'\n---\n'+original.slice(fm[0].length));
      patch='Removed upstream automatic Stop hook from SKILL.md; scripts not executed.';
    }
    if(/^allowed-tools\s*:/m.test(fs.readFileSync(installedSkill,'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||''))throw Error('Review broad tool authorization before enabling this skill.');
    fs.writeFileSync(path.join(staged,'UPSTREAM-SOURCE.json'),JSON.stringify({repository:pack.repository,commit:pack.commit,path:pack.path,license:pack.license,patch},null,2)+'\n',{flag:'wx'});
    try{fs.lstatSync(destination);throw Error('Destination appeared; refusing overwrite');}catch(e){if(e.code!=='ENOENT')throw e;}
    fs.renameSync(staged,destination);
    const countFiles=p=>fs.statSync(p).isDirectory()?fs.readdirSync(p).reduce((sum,n)=>sum+countFiles(path.join(p,n)),0):1;
    console.log('Installed local files: '+id+' @ '+pack.commit+'; files='+countFiles(destination));
  } finally {if(stage)fs.rmSync(stage,{recursive:true,force:true});fs.rmSync(temp,{recursive:true,force:true});}
}
if(validationOnly)root=fs.mkdtempSync(path.join(os.tmpdir(),'ui-ux-validation-'));
try {
  for(const id of ids)install(id);
  console.log(validationOnly?'Isolated copy validation finished; copied files are temporary.':'File installation finished. No third-party script, hook, runtime package or deployment ran.');
} finally {if(validationOnly)fs.rmSync(root,{recursive:true,force:true});}
