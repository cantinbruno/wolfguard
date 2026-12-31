import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

// Only the deletion function is run, on a throwaway folder: the real cleanup targets are never touched.
test('the cleanup deletes old files only and never follows a junction out of the folder', {skip: process.platform !== 'win32'}, () => {
  const script = readFileSync(new URL('../../agent/endpoint.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
  const source = script.match(/\nfunction Clear-Old\([\s\S]*?\n}\n/)[0];
  const base = mkdtempSync(path.join(tmpdir(), 'wg-clean-'));
  try {
    const root = path.join(base, 'temp'), outside = path.join(base, 'documents');
    mkdirSync(path.join(root, 'sub'), {recursive: true}); mkdirSync(outside);
    const old = path.join(root, 'sub', 'old.tmp'), precious = path.join(outside, 'precious.txt');
    for (const file of [old, precious]) { writeFileSync(file, 'x'.repeat(100)); utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1)); }
    symlinkSync(outside, path.join(root, 'link'), 'junction');
    // The age also looks at the creation date, which Node cannot set.
    const run = days => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-ChildItem -LiteralPath '" + path.join(root, 'sub') + "','" + outside + "' -File|ForEach-Object{$_.CreationTimeUtc=[DateTime]'2020-01-01'};" + source + "\nClear-Old '" + root + "' " + days + '|ConvertTo-Json -Compress'], {encoding: 'utf8'}));
    writeFileSync(path.join(root, 'recent.tmp'), 'new');
    assert.deepEqual(run(1), {files: 1, bytes: 100});
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(path.join(root, 'recent.tmp')), true, 'a recent file stays');
    assert.equal(existsSync(precious), true, 'nothing behind a junction is deleted');
  } finally { rmSync(base, {recursive: true, force: true}); }
});

// The firewall commands are replaced by stand-ins: this PC's rules are never touched.
test('blocked addresses: new rules come before the old ones go, and a rule already gone is not a failure', {skip: process.platform !== 'win32'}, () => {
  const script = readFileSync(new URL('../../agent/endpoint.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
  const source = script.match(/\nif\(\$Operation -eq 'webfilter'\)\{\n[\s\S]*?\n}\n/)[0].replace('\n  exit\n', '\n');
  const run = (gone, stuck) => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference='Stop';$admin=$true;$Operation='webfilter';$script:log=@();$script:rules=@('old1','old2')
function Get-NetFirewallRule{[CmdletBinding()]param($Group)foreach($name in $script:rules){[pscustomobject]@{Name=$name}}}
function New-NetFirewallRule{[CmdletBinding()]param($DisplayName,$Group,$Direction,$Action,$RemoteAddress,$Profile)$script:rules+=$DisplayName;$script:log+='new'}
function Remove-NetFirewallRule{[CmdletBinding()]param([Parameter(ValueFromPipeline=$true)]$InputObject)process{$script:log+='remove';$name=$InputObject.Name
if($name -eq '${stuck}'){Write-Error 'refus'}else{$script:rules=@($script:rules|Where-Object{$_ -ne $name});if($name -eq '${gone}'){Write-Error 'Le fichier specifie est introuvable.'}}}}
$result=$(${source.trim()})
@{result=($result|ConvertFrom-Json);log=$script:log;rules=$script:rules}|ConvertTo-Json -Depth 4 -Compress`], {encoding: 'utf8', input: JSON.stringify({addresses: Array.from({length: 150}, (_, i) => '203.0.113.' + i)})}));
  const missing = run('old1', '');
  assert.equal(missing.result.ok, true);
  assert.deepEqual(missing.log, ['new', 'new', 'remove', 'remove']);
  assert.deepEqual(missing.rules, ['WolfGuard Web Filter 1', 'WolfGuard Web Filter 2']);
  assert.equal(run('', 'old2').result.ok, false, 'an old rule that stays is reported');
});
