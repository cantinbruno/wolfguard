import {createPublicKey, verify} from 'node:crypto';
// Public half of the agent release key (Ed25519). The private half stays encrypted on the owner's PC
// (scripts/agent-release-key.mjs). A release whose signature does not match is never installed, even if its
// files and fingerprints were replaced on the download site.
export const RELEASE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAWn1+uDRDhImmAmMCZYpTq88zd4sAPlwG+fWgS+BzMME=';
// What is signed: the version and every published file with its SHA-256, in a fixed order.
export function releaseMessage(release) {
  const files = Object.entries(release?.files || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return ['WolfGuard agent release v1', String(release?.version || ''), ...files.map(([name, hash]) => name + '=' + hash)].join('\n');
}
export function verifyRelease(release, publicKey = RELEASE_PUBLIC_KEY) {
  if (!publicKey) throw new Error('Clé de vérification des mises à jour absente.');
  if (typeof release?.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(release.signature))
    throw new Error('Mise à jour non signée : installation refusée.');
  const key = createPublicKey({key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki'});
  if (!verify(null, Buffer.from(releaseMessage(release)), key, Buffer.from(release.signature, 'base64')))
    throw new Error('Signature de la mise à jour invalide : installation refusée.');
  return release;
}
