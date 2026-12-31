import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../../app/js/ui/autofill-bridge.js',import.meta.url),'utf8');
function page(items,vaultKey='key'){
  const context={state:{vaultKey},window:{addEventListener(){}},URL,isDeleted:item=>!!item.deletedAt,all:async()=>items,vaultData:async item=>item.data};
  vm.runInNewContext(source,context);const answer=context.autofillAnswer;context.autofillAnswer=async request=>JSON.parse(JSON.stringify(await answer(request)));return context;
}
const items=[
  {id:'a',type:'vault',title:'Mail',data:{url:'https://mail.example.com/login',username:'moi',password:'p1'}},
  {id:'b',type:'vault',title:'Racine',data:{url:'example.com',username:'root',password:'p2'}},
  {id:'c',type:'vault',title:'Box',data:{url:'http://192.168.1.1',username:'admin',password:'p3'}},
  {id:'d',type:'vault',title:'Scellé',data:{url:'https://example.com',username:'x',password:'',locked:true}},
  {id:'e',type:'vault',title:'Supprimé',deletedAt:1,data:{url:'https://example.com',username:'y',password:'p5'}},
  {id:'f',type:'memo',title:'Note',data:{url:'https://example.com'}}
];

test('autofill lists matching entries without passwords',async()=>{
  const {autofillAnswer}=page(items);
  const {entries}=await autofillAnswer({host:'mail.example.com',protocol:'https:'});
  assert.deepEqual(entries.map(entry=>entry.id),['a','b','d']);
  assert.ok(entries.every(entry=>!('password' in entry)));
});
test('autofill never matches look-alike hosts',async()=>{
  const {autofillAnswer,autofillHostMatches}=page(items);
  for(const host of ['example.com.evil.net','evilexample.com','mail.example.co'])assert.deepEqual((await autofillAnswer({host})).entries.map(entry=>entry.id),[]);
  assert.equal(autofillHostMatches('javascript://example.com','example.com','https:'),false);
});
test('plain http pages only get entries saved with http',async()=>{
  const {autofillAnswer}=page(items);
  assert.deepEqual((await autofillAnswer({host:'example.com',protocol:'http:'})).entries.map(entry=>entry.id),[]);
  assert.deepEqual(await autofillAnswer({host:'192.168.1.1',protocol:'http:',id:'c'}),{username:'admin',password:'p3'});
});
test('a password is given only for a picked entry of this site, never when locked',async()=>{
  const {autofillAnswer}=page(items);
  assert.deepEqual(await autofillAnswer({host:'example.com',id:'b'}),{username:'root',password:'p2'});
  assert.match((await autofillAnswer({host:'other.org',id:'b'})).error,/introuvable/);
  assert.match((await autofillAnswer({host:'example.com',id:'d'})).error,/bout en bout/);
  assert.match((await page(items,null).autofillAnswer({host:'example.com'})).error,/Déverrouille/);
  assert.match((await autofillAnswer({host:'bad host'})).error,/invalide/);
});
