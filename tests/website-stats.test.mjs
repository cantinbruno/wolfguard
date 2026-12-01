import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './endpoint-fixture.mjs';

test('the visit counter only counts registered origins, keeps no personal data and reports totals to the owner',async()=>{
  const s=await setup();try{
    await s.initialize();
    const owner=await s.login('proprietaire@example.invalid','09876543');
    const site='https://www.example-site.fr',hit=(path,referrer,origin=site,country='FR')=>s.api('website/hit',{p:path,r:referrer},null,{Origin:origin,'CF-IPCountry':country});
    assert.equal((await hit('/')).status,204);
    let stats=await(await s.api('website/stats?days=30',undefined,owner.token)).json();assert.equal(stats.total,0,'an unregistered site is ignored');
    assert.equal((await s.api('website/origins',{origin:'http://insecure.example'},owner.token)).status,400);
    assert.equal((await s.api('website/origins',{origin:site},owner.token)).status,200);
    await hit('/','https://www.google.com/search?q=secret');await hit('/outils/dns.html?x=1#top','https://www.example-site.fr/');await hit('/','',site,'DE');
    await hit('/','','https://evil.example');
    stats=await(await s.api('website/stats?days=30',undefined,owner.token)).json();
    assert.equal(stats.total,3);assert.deepEqual(stats.pages.map(row=>row.name),['/','/outils/dns.html']);
    assert.deepEqual(stats.referrers,[{name:'google.com',hits:1}],'the referring site only, never the query; its own pages are not a referrer');
    assert.deepEqual(stats.countries.map(row=>row.name).sort(),['DE','FR']);
    assert.equal(JSON.stringify(stats).includes('secret'),false);
    const columns=s.env.DB.db.prepare("SELECT name FROM pragma_table_info('site_hits')").all().map(row=>row.name);
    assert.deepEqual(columns,['day','path','ref','country','hits'],'no address, no user agent, no identifier');
    // journal
    assert.equal((await s.api('website/log',{action:'publish',summary:'Test',pages:3},owner.token)).status,200);
    assert.equal((await s.api('website/log',{action:'drop table'},owner.token)).status,400);
    const logs=await(await s.api('logs?kind=website',undefined,owner.token)).json();
    assert.equal(logs.events.length,1);assert.equal(logs.events[0].details.action,'publish');
    // a stranger cannot read the statistics
    assert.equal((await s.api('website/stats',undefined,null)).status,401);
  }finally{s.env.DB.db.close();}
});
