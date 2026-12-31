import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seal, unseal} from '../../scripts/secours.mjs';

test('a rescue copy opens with its password only', () => {
  const payload = {signingKey: 'abc', backups: {'wolfguard-db-20261208-030000.sql.enc': 'AAAA'}};
  const sealed = seal(payload, 'un mot de passe long');
  assert.deepEqual(unseal(sealed, 'un mot de passe long'), payload);
  assert.throws(() => unseal(sealed, 'un autre mot de passe'), /Mot de passe incorrect/);
  const damaged = Buffer.from(sealed);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => unseal(damaged, 'un mot de passe long'), /Mot de passe incorrect/);
});
