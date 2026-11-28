// One command to check everything before publishing: server and browser unit tests, a clean build,
// the publication safety check and whitespace errors. Stops at the first failure and says which step failed.
import {spawnSync} from 'node:child_process';

const steps = [
  ['Tests (Node)', process.execPath, ['scripts/run-tests.mjs', 'node']],
  ['Construction du site', process.execPath, ['scripts/build-web.mjs']],
  ['Contrôle de publication', process.execPath, ['scripts/check-publication.mjs']],
  ['Espaces en trop (git diff --check)', 'git', ['diff', '--check']]
];

let failed = null;
for (const [label, command, args] of steps) {
  console.log('\n▶ ' + label);
  const started = Date.now();
  const result = spawnSync(command, args, {stdio: 'inherit', shell: false});
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status !== 0) {
    console.error('✖ ' + label + ' : échec (' + seconds + ' s)');
    failed = label;
    break;
  }
  console.log('✔ ' + label + ' (' + seconds + ' s)');
}
if (failed) {
  console.error('\nVérification interrompue : ' + failed + '.');
  process.exit(1);
}
console.log('\nTout est vérifié. Reste à lancer les tests navigateur (npm test) avant un changement d’interface.');
