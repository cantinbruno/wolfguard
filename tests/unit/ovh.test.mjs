import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ovhSignature,recordInput,handleDomainZoneAPI} from '../../server/lib/wolfguard/ovh.mjs';

const env={OVH_APPLICATION_KEY:'ak',OVH_APPLICATION_SECRET:'as',OVH_CONSUMER_KEY:'ck'};
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const json=data=>data;

test('requests are signed the way OVH documents: $1$ + SHA-1 of secret+consumer+method+url+body+timestamp',async()=>{
  const expected='$1$'+createHash('sha1').update('as+ck+GET+https://eu.api.ovh.com/1.0/domain/zone++1700000000').digest('hex');
  assert.equal(await ovhSignature('as','ck','GET','https://eu.api.ovh.com/1.0/domain/zone','','1700000000'),expected);
});

test('only a known type, a host inside the zone, a bounded value and TTL are accepted',()=>{
  assert.deepEqual(recordInput({fieldType:'txt',subDomain:'_DMARC',target:'v=DMARC1; p=reject',ttl:''}),{fieldType:'TXT',subDomain:'_dmarc',target:'v=DMARC1; p=reject',ttl:0});
  assert.equal(recordInput({fieldType:'A',subDomain:'@',target:'192.0.2.1'}).subDomain,'');
  for(const bad of [{fieldType:'SOA',target:'x'},{fieldType:'A',subDomain:'a b',target:'x'},{fieldType:'A',target:''},{fieldType:'TXT',target:'a\nb'},{fieldType:'A',target:'x',ttl:999999}])
    assert.throws(()=>recordInput(bad),undefined,JSON.stringify(bad));
});

test('the zone is listed, a record added is applied with a refresh, and a zone the key cannot reach is refused',async()=>{
  const calls=[];
  const fetcher=async(url,options)=>{const path=url.replace('https://eu.api.ovh.com/1.0','');calls.push(options.method+' '+path+(options.body?' '+options.body:''));
    assert.ok(options.headers['x-ovh-signature'].startsWith('$1$'));
    const data={'/domain/zone':['exemple.fr'],'/domain/zone/exemple.fr/record':[11,12],'/domain/zone/exemple.fr/record/11':{id:11,fieldType:'A',subDomain:'',target:'192.0.2.1',ttl:0},'/domain/zone/exemple.fr/record/12':{id:12,fieldType:'CNAME',subDomain:'www',target:'exemple.fr.',ttl:3600},'/domain/zone/exemple.fr/dnssec':{status:'disabled'},'/domain/exemple.fr/serviceInfos':{expiration:'2029-02-10',renew:{automatic:true}}}[path];
    return new Response(data===undefined?'null':JSON.stringify(data),{status:200});};
  const logs=[];const envWithDb={...env,DB:{prepare:()=>({bind:()=>({first:async()=>null,run:async()=>{logs.push(1);}}),first:async()=>({seq:0})})}};
  const view=await handleDomainZoneAPI(new Request('https://t/api/domain/zone'),env,0,{user:{username:'admin'}},{fail,json},fetcher);
  assert.deepEqual(view.records.map(row=>row.fieldType+' '+row.subDomain),['A ','CNAME www']);
  assert.equal(view.dnssec,'disabled');assert.equal(view.autoRenew,true);
  calls.length=0;
  const added=await handleDomainZoneAPI(new Request('https://t/api/domain/record/create',{method:'POST'}),envWithDb,0,{user:{username:'admin'}},{fail,json,body:async()=>({zone:'exemple.fr',fieldType:'TXT',subDomain:'',target:'v=spf1 -all'})},fetcher);
  assert.equal(added.ok,true);
  assert.deepEqual(calls.slice(1),['POST /domain/zone/exemple.fr/record {"fieldType":"TXT","subDomain":"","target":"v=spf1 -all","ttl":0}','POST /domain/zone/exemple.fr/refresh']);
  await assert.rejects(()=>handleDomainZoneAPI(new Request('https://t/api/domain/record/create',{method:'POST'}),env,0,{user:{}},{fail,json,body:async()=>({zone:'autre.fr',fieldType:'TXT',target:'x'})},fetcher),/pas accessible/);
  assert.deepEqual(await handleDomainZoneAPI(new Request('https://t/api/domain/zone'),{},0,{},{fail,json},fetcher),{configured:false});
});

test('side column routes: rights missing is said, restore only takes a listed version, import and redirections are checked',async()=>{
  const calls=[];
  const fetcher=async(url,options={})=>{
    if(!url.startsWith('https://eu.api.ovh.com'))return Response.json({Answer:[{type:1,data:'192.0.2.1'}]});
    const path=url.replace('https://eu.api.ovh.com/1.0','');calls.push(options.method+' '+path);
    if(path.startsWith('/email/'))return new Response('{"message":"not granted"}',{status:403});
    return Response.json({'/domain/zone':['exemple.fr'],'/domain/zone/exemple.fr/history':['2026-12-01T10:00:00+01:00','2026-12-09T08:00:00+01:00'],'/domain/exemple.fr':{transferLockStatus:'unavailable'}}[path]??null);};
  const envWithDb={...env,DB:{prepare:()=>({bind:()=>({first:async()=>null,run:async()=>{}}),first:async()=>({seq:0})})}};
  const call=(path,body)=>handleDomainZoneAPI(new Request('https://t/api/domain/'+path,body?{method:'POST'}:{}),envWithDb,0,{user:{}},{fail,json,body:async()=>body},fetcher);
  const extras=await call('extras?zone=exemple.fr');
  assert.deepEqual(extras,{history:['2026-12-09T08:00:00+01:00','2026-12-01T10:00:00+01:00'],lock:'unavailable',mail:{error:'rights'}});
  const prop=await call('propagation?zone=exemple.fr&q=A%3A,SOA%3Ax,A%3Aa%2Fb');
  assert.deepEqual(prop.results,[{type:'A',subDomain:'',answers:{Cloudflare:['192.0.2.1'],Google:['192.0.2.1']}}]);
  calls.length=0;
  await call('restore',{zone:'exemple.fr',date:'2026-12-01T10:00:00+01:00'});
  assert.equal(calls.at(-1),'POST /domain/zone/exemple.fr/history/2026-12-01T10%3A00%3A00%2B01%3A00/restore');
  await assert.rejects(()=>call('restore',{zone:'exemple.fr',date:'../x'}),/invalide/);
  await assert.rejects(()=>call('import',{zone:'exemple.fr',zoneFile:'rien'}),/invalide/);
  await assert.rejects(()=>call('redirect/create',{zone:'exemple.fr',from:'a@b',to:'x@y.fr'}),/invalide/);
  await assert.rejects(()=>call('redirect/delete',{zone:'exemple.fr',id:'../1'}),/invalide/);
});
