import test from 'node:test';
import assert from 'node:assert/strict';
import {domainCheck,domainName} from '../server/lib/wolfguard/domain-check.mjs';

const reply=body=>new Response(JSON.stringify(body),{status:200});
const fake=async url=>{
  const u=new URL(url);
  if(u.hostname==='cloudflare-dns.com'){const name=u.searchParams.get('name');
    const data={'exemple.fr':['"v=spf1 include:_spf.google.com ~all"','"google-site-verification=x"'],'_dmarc.exemple.fr':['"v=DMARC1; p=none"'],'google._domainkey.exemple.fr':['"v=DKIM1; k=rsa; " "p=MIIB"']}[name]||[];
    return reply({Answer:data.map(text=>({type:16,data:text}))});}
  if(u.hostname==='rdap.org')return reply({events:[{eventAction:'registration',eventDate:'2010-01-01T00:00:00Z'},{eventAction:'expiration',eventDate:'2027-03-01T00:00:00Z'}],entities:[{roles:['registrar'],vcardArray:['vcard',[['fn',{},'text','OVH']]]}],status:['active']});
  if(u.hostname==='crt.sh')return reply([{name_value:'autre.fr',not_after:'2030-01-01T00:00:00'},{name_value:'exemple.fr\nwww.exemple.fr',issuer_name:"C=US, O=Let's Encrypt, CN=R11",not_before:'2026-11-01T00:00:00',not_after:'2027-01-30T00:00:00'}]);
  throw new Error('unexpected '+url);
};

test('a domain name is cleaned and anything else is refused',()=>{
  assert.equal(domainName(' https://Exemple.fr/page?x=1 '),'exemple.fr');
  for(const bad of ['localhost','127.0.0.1','exemple..fr','a b.fr','x'.repeat(300)+'.fr'])assert.equal(domainName(bad),null,bad);
});

test('mail records, registration and certificate are read from public services',async()=>{
  const result=await domainCheck('exemple.fr',fake);
  assert.equal(result.mail.value.spf,'v=spf1 include:_spf.google.com ~all');
  assert.equal(result.mail.value.dmarcPolicy,'none');
  assert.deepEqual(result.mail.value.dkim,['google']);
  assert.equal(result.whois.value.registrar,'OVH');assert.equal(result.whois.value.expires,'2027-03-01T00:00:00Z');
  assert.equal(result.tls.value.issuer,"Let's Encrypt");assert.equal(result.tls.value.notAfter,'2027-01-30T00:00:00Z');
});

test('one public service failing leaves the other checks',async()=>{
  const result=await domainCheck('exemple.fr',async url=>url.includes('crt.sh')?new Response('',{status:502}):fake(url));
  assert.match(result.tls.error,/502/);assert.ok(result.mail.value&&result.whois.value);
});

test('a www host reads mail records and registration from its domain, and the certificate from CertSpotter first',async()=>{
  const seen=[];
  const result=await domainCheck('www.exemple.fr',async url=>{seen.push(url);const u=new URL(url);
    if(u.hostname==='rdap.org'&&u.pathname.endsWith('/www.exemple.fr'))return new Response('',{status:404});
    if(u.hostname==='api.certspotter.com')return reply([{dns_names:['exemple.fr','www.exemple.fr'],issuer:{name:"C=US, O=Let's Encrypt, CN=R12"},not_before:'2026-11-01T00:00:00Z',not_after:'2099-01-01T00:00:00Z',revoked:false}]);
    return fake(url);});
  assert.equal(result.mail.value.spf,'v=spf1 include:_spf.google.com ~all');
  assert.equal(result.whois.value.registrar,'OVH');
  assert.equal(result.tls.value.notAfter,'2099-01-01T00:00:00Z');
  assert.ok(!seen.some(url=>url.includes('crt.sh')),'crt.sh is not asked when CertSpotter answered');
});
