import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import {Fragment,createElement} from 'react';
import {matchesArabicSearch} from '../src/accounting.ts';

const source=readFileSync(new URL('../src/Prototype.tsx',import.meta.url),'utf8')
  .match(/^function ReferenceAccountManager[\s\S]*?^\}/m)?.[0];
assert.ok(source);
const runtime=transformSync(source,{loader:'tsx',jsxFactory:'h',jsxFragment:'Fragment'}).code;
function scenario(count,props={}) {
  const accounts=Array.from({length:count},(_,n)=>({id:'a'+n,name:'حساب اصطناعي '+n,currency:'ريال',isCashAccount:n%2===0}));
  accounts.push({id:'foreign',name:'حساب أجنبي',currency:'دولار',isCashAccount:true});
  const slots=[]; let cursor=0, selected=null, closes=0, mutations=0;
  const localState=(initial)=>{const index=cursor++;if(!(index in slots))slots[index]=initial;return [slots[index],update=>{slots[index]=typeof update==='function'?update(slots[index]):update;}];};
  const render=Function('h','Fragment','useWorkspace','useKeyboard','useState','useBackLayer','matchesArabicSearch','ReferenceManagerDialog','KeyboardInput','AccountCreateModal','deleteAccount',runtime+';return ReferenceAccountManager;')(
    createElement,Fragment,()=>({uid:'qa',accounts}),()=>({hide(){}}),localState,()=>{},matchesArabicSearch,
    'qa-dialog','qa-keyboard-input','qa-account-form',()=>{mutations++;});
  const tree=()=>{cursor=0;return render({cash:false,currency:'ريال',onSelect:id=>{selected=id;},onClose:()=>{closes++;},...props});};
  const all=(node,p)=>Array.isArray(node)?node.flatMap(e=>all(e,p)):node?.props?[...(p(node)?[node]:[]),...all(node.props.children,p),...all(node.props.footer,p)]:[];
  const first=(root,p)=>{const result=all(root,p)[0];assert.ok(result,'expected visible control');return result;};
  const button=(root,label)=>first(root,e=>e.type==='button'&&e.props.children===label);
  const action=(root,label)=>first(root,e=>e.type==='button'&&e.props['aria-label']===label);
  const query=text=>first(tree(),e=>e.type==='qa-keyboard-input').props.onChange({target:{value:text}});
  const rows=root=>all(root,e=>e.type==='article');
  return {tree,button,action,query,rows,first,selected:()=>selected,closes:()=>closes,mutations:()=>mutations};
}
test('page stays bounded and an account beyond the first page can be selected',()=>{
  const s=scenario(161);
  assert.equal(s.rows(s.tree()).length,80);
  assert.equal(s.button(s.tree(),'السابق').props.disabled,true);
  s.button(s.tree(),'التالي').props.onClick();
  assert.equal(s.rows(s.tree()).length,80);
  s.button(s.tree(),'التالي').props.onClick();
  assert.equal(s.rows(s.tree()).length,1);
  assert.equal(s.button(s.tree(),'التالي').props.disabled,true);
  s.action(s.tree(),'حساب اصطناعي 160 — اختيار والعودة').props.onClick();
  assert.equal(s.selected(),'a160');
  assert.equal(s.mutations(),0);
});
test('search scans all scoped records and resets the page, including no-match and clearing',()=>{
  const s=scenario(161);
  s.button(s.tree(),'التالي').props.onClick();
  s.query('160');
  assert.equal(s.rows(s.tree()).length,1);
  s.action(s.tree(),'حساب اصطناعي 160 — اختيار والعودة');
  s.query('أجنبي');
  assert.equal(s.rows(s.tree()).length,0);
  s.first(s.tree(),e=>e.props.children==='لا توجد حسابات مطابقة.');
  s.query('');
  assert.equal(s.rows(s.tree()).length,80);
  s.action(s.tree(),'حساب اصطناعي 0 — اختيار والعودة');
});
test('edit/add/confirm-delete/cancel remain available and cancel does not mutate',()=>{
  const s=scenario(161);
  s.button(s.tree(),'التالي').props.onClick();
  s.action(s.tree(),'تعديل حساب اصطناعي 80').props.onClick();
  s.first(s.tree(),e=>e.type==='qa-account-form').props.onClose();
  s.action(s.tree(),'حذف حساب اصطناعي 80').props.onClick();
  s.button(s.tree(),'تأكيد الحذف');
  s.button(s.tree(),'إلغاء الحذف').props.onClick();
  s.action(s.tree(),'حساب اصطناعي 80 — اختيار والعودة');
  s.button(s.tree(),'إضافة حساب').props.onClick();
  assert.equal(s.first(s.tree(),e=>e.type==='qa-account-form').props.initialAccount,undefined);
  s.first(s.tree(),e=>e.type==='qa-account-form').props.onClose();
  s.button(s.tree(),'إلغاء والعودة').props.onClick();
  assert.equal(s.mutations(),0);
  assert.equal(s.closes(),1);
});
