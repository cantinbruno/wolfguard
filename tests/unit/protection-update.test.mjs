import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {protectionUpdateCommand} from '../../agent/update-command.mjs';
import {createAutoUpdater,installProtectionUpdate} from '../../agent/auto-update.mjs';

const release={version:'a'.repeat(64),files:{'WolfGuard-Agent-Windows.exe':'b'.repeat(64),'WolfGuard-Agent-Linux.zip':'c'.repeat(64),'WolfGuard-Agent-macOS.zip':'d'.repeat(64)}};

test('the administrator component downloads, verifies and refreshes itself from the published release only',()=>{
  const script=protectionUpdateCommand('linux',release,1000);
  assert.match(script,/curl --fail --location --proto '=https'/);
  assert.match(script,/\[ "\$actual" = 'c{64}' \]/,'the archive hash is checked before anything is unpacked');
  assert.ok(script.indexOf('sha256sum')<script.indexOf('unzip'),'verification precedes extraction');
  assert.match(script,/Start-Agent\.sh" --refresh-protection 1000\n/);
  assert.match(script,/WOLFGUARD_PROTECTION_UPDATED/);
  assert.match(protectionUpdateCommand('darwin',release,501),/macOS\.zip/);
});

test('only a valid release, a supported system and a real account are accepted',()=>{
  assert.throws(()=>protectionUpdateCommand('win32',release,1000));
  assert.throws(()=>protectionUpdateCommand('linux',release,0),'root itself is never the account to refresh');
  assert.throws(()=>protectionUpdateCommand('linux',release,'1000; rm -rf /'));
  assert.throws(()=>protectionUpdateCommand('linux',{...release,version:'nope'},1000));
  assert.throws(()=>protectionUpdateCommand('linux',{...release,files:{...release.files,'WolfGuard-Agent-Linux.zip':'x'}},1000));
});

test('the component asks to restart only after a confirmed, verified refresh',async()=>{
  const calls=[];
  const updater=createAutoUpdater({platform:'linux',version:'f'.repeat(64),now:()=>Date.now(),release:async()=>release,install:async(platform,target)=>{calls.push([platform,target.version]);}});
  assert.equal(await updater({}),true,'a newer release is installed and the caller is told to restart');
  assert.deepEqual(calls,[['linux','a'.repeat(64)]]);
  const current=createAutoUpdater({platform:'linux',version:'a'.repeat(64),now:()=>Date.now(),release:async()=>release,install:async()=>{throw new Error('must not install the current version');}});
  assert.equal(await current({}),false,'nothing to do when the version is current');
  const failing=createAutoUpdater({platform:'linux',version:'f'.repeat(64),now:()=>Date.now(),release:async()=>release,install:async()=>{throw new Error('download failed');}});
  assert.equal(await failing({}),false,'a failed refresh never restarts the component');
});

test('installing the refresh requires the confirmation marker from the script',async()=>{
  const uid=1000;
  await installProtectionUpdate('linux',release,{uid,run:async(file,args,options)=>{assert.equal(file,'/bin/sh');assert.deepEqual(args,['-s']);assert.match(options.input,/--refresh-protection 1000/);return 'WOLFGUARD_PROTECTION_UPDATED\n';}});
  await assert.rejects(installProtectionUpdate('linux',release,{uid,run:async()=>'nothing'}));
});

test('the installer script and the launcher expose the refresh entry point',()=>{
  const installer=readFileSync(new URL('../../agent/install-service.mjs',import.meta.url),'utf8');
  assert.match(installer,/args\[0\]==='--refresh-protection'/);
  assert.match(installer,/\['restart',unit\]/,'a reinstall restarts the protection component');
});
