// Local preview of every page, drafts included, with a placeholder seller. Written outside the project so it can
// never be published by mistake:  node boutique/apercu.mjs
import {readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {build} from './build.mjs';

const catalogue = JSON.parse(readFileSync(new URL('./products.json', import.meta.url), 'utf8'));
const identity = {nom: '[Ton nom]', adresse: '[Ton adresse]', email: 'toi@example.invalid', siret: '[SIRET à obtenir]', mediateur: '[Médiateur à choisir]'};
catalogue.products = catalogue.products.map(product => ({...product, draft: false, soon: true, stock: false}));
console.log(build({catalogue, identity, out: path.join(os.tmpdir(), 'boutique-apercu')}));
