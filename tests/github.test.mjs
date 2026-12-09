import test from 'node:test';
import assert from 'node:assert/strict';
import {handleGithubAPI} from '../server/lib/wolfguard/github.mjs';

const env={GITHUB_TOKEN:'t',DB:{prepare:()=>({bind:()=>({first:async()=>null,run:async()=>{}}),first:async()=>({seq:0})})}};
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const json=data=>data;
const calls=[];
const fetcher=async(url,options)=>{const path=url.replace('https://api.github.com','');calls.push(options.method+' '+path);
  assert.equal(options.headers.authorization,'Bearer t');
  const data={'/user':{login:'moi'},'/user/repos?affiliation=owner&sort=pushed&per_page=40':[{name:'a',full_name:'moi/a',html_url:'u',private:false,open_issues_count:2,has_pages:true,pushed_at:'2026-12-01'},{name:'b',full_name:'moi/b',archived:true}],'/repos/moi/a/actions/runs?per_page=1':{workflow_runs:[{id:5,name:'tests',status:'completed',conclusion:'failure',html_url:'r',updated_at:'x'}]}}[path];
  return new Response(JSON.stringify(data??null),{status:200});};
const call=(path,body)=>handleGithubAPI(new Request('https://t/api/github/'+path,body?{method:'POST'}:{}),env,0,{user:{}},{fail,json,body:async()=>body},fetcher);

test('without a token the page is told to set one up',async()=>{
  assert.deepEqual(await handleGithubAPI(new Request('https://t/api/github/overview'),{},0,{},{fail,json},fetcher),{configured:false});
});
test('repositories come with their last run, archived ones are not asked for runs',async()=>{
  const view=await call('overview');
  assert.equal(view.login,'moi');assert.equal(view.repos[0].run.conclusion,'failure');assert.equal(view.repos[1].run,null);
});
test('a re-run uses the token owner and only accepts a plain repo name and run number',async()=>{
  calls.length=0;
  await call('rerun',{repo:'a',id:5});
  assert.equal(calls.at(-1),'POST /repos/moi/a/actions/runs/5/rerun-failed-jobs');
  for(const bad of [{repo:'../x',id:5},{repo:'a',id:'x'},{repo:'a',id:0}])await assert.rejects(()=>call('rerun',bad),/invalide/);
});
