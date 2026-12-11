import path from 'node:path';
import fs from 'node:fs';
import {inspect} from 'node:util';

const base=process.cwd(), seen=new Map(), stderr=new Map(), stdout=new Map();
function normal(value){
  return String(value??'').split(base).join('<checkout>').replaceAll('\\','/').replace(/\u001b\[[0-9;]*m/g,'');
}
function location(v){
  if(!v)return '';
  const cleaned=normal(v).replace(/^file:\/\//,'').replace(/^<checkout>\//,'');
  const i=cleaned.indexOf('/tests/');
  return i>=0?cleaned.slice(i+1):cleaned;
}
function fields(err){
  if(!err)return null;
  const rec={type:err.name??null,code:err.code??null,message:normal(err.message),failureType:err.failureType??null};
  for(const k of ['expected','actual','operator'])if(k in err)rec[k]=normal(inspect(err[k],{depth:2,maxStringLength:800,breakLength:180})).slice(0,1200);
  if(err.cause&&err.cause!==err)rec.cause=typeof err.cause==='object'?fields(err.cause):normal(err.cause);
  if(err.stack)rec.stack=normal(err.stack).split('\n').slice(0,9).join('\n');
  return rec;
}
export default async function* report(events){
  for await(const {type,data:v} of events){
    const file=location(v.file);
    if(type==='test:stderr'||type==='test:stdout'){
      const map=type==='test:stderr'?stderr:stdout;
      const old=map.get(file)??'';
      map.set(file,(old+normal(v.message)).slice(-32000));
    }else if(type==='test:pass'||type==='test:fail'){
      let name=normal(v.name).trim();
      if(name.startsWith('<checkout>/')||name.includes('/tests/')&&!name.includes(' '))name=location(name);
      const id=file+' :: '+name;
      const occurrence=(seen.get(id)??0)+1;seen.set(id,occurrence);
      const status=v.skip?'skip':v.todo?'todo':type==='test:fail'?'fail':'pass';
      const record={file,name,occurrence,status,nesting:v.nesting,line:v.line};
      if(v.skip)record.reason=v.skip;if(v.todo)record.reason=v.todo;
      if(status==='fail'){
        record.error=fields(v.details?.error);
        record.stderr=stderr.get(file)??'';
        record.stdout=(stdout.get(file)??'').slice(-2200);
      }
      yield JSON.stringify(record)+'\n';
    }else if(type==='test:summary'&&!v.file){
      yield JSON.stringify({summary:v.counts??{},success:v.success})+'\n';
    }
  }
}
