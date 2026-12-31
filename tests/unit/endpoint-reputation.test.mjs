import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

test('a Windows tool or a missing parent is never reputable', {skip: process.platform !== 'win32'}, () => {
  const script = readFileSync(new URL('../../agent/endpoint.ps1', import.meta.url), 'utf8').replace(/\r/g, '');
  const source = script.match(/\nfunction Test-Reputable\([\s\S]*?\n}\n/)[0];
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    source + "\nTest-Reputable \"$PSHOME\powershell.exe\"; Test-Reputable ''; Test-Reputable 'C:\absent.exe'"], {encoding: 'utf8', env: {...process.env, PSModulePath: ''}});
  assert.deepEqual(output.trim().split(/\s+/), ['False', 'False', 'False']);
});
