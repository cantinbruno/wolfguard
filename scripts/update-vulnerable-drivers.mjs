// Refreshes agent/vulnerable-drivers.json from LOLDrivers (https://www.loldrivers.io, Apache-2.0): the SHA-256 of every
// driver known to be vulnerable or malicious. Run it, then build and publish, to ship a newer list with the agent.
import {writeFile} from 'node:fs/promises';
const response=await fetch('https://www.loldrivers.io/api/drivers.json',{signal:AbortSignal.timeout(120000)});
if(!response.ok)throw new Error('LOLDrivers indisponible : '+response.status);
const drivers=await response.json();
const hashes=new Set();
for(const driver of drivers)for(const sample of driver.KnownVulnerableSamples||[])if(/^[0-9a-f]{64}$/i.test(sample.SHA256||''))hashes.add(sample.SHA256.toLowerCase());
if(hashes.size<1000)throw new Error('Liste anormalement courte : '+hashes.size+' empreintes, fichier non écrit.');
const list={source:'https://www.loldrivers.io',licence:'Apache-2.0',updated:new Date().toISOString().slice(0,10),sha256:[...hashes].sort()};
await writeFile(new URL('../agent/vulnerable-drivers.json',import.meta.url),JSON.stringify(list));
console.log(hashes.size+' empreintes de pilotes vulnérables enregistrées.');
