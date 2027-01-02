const WolfGuardCrypto = (() => {
// Native Web Crypto only. PINs and extractable keys are never persisted.
const FORMAT = 'wolfguard-web';
const ITERATIONS = 600000;
const WORKSPACE_VERSION = 3;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_BACKUP_BYTES = Math.ceil(MAX_BYTES * 4 / 3) + 4096;
const MAX_BACKUP_FILE_BYTES = Math.ceil(MAX_BACKUP_BYTES * 4 / 3) + 4096;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
function aad(value) {
  if (value.version === WORKSPACE_VERSION) return encoder.encode(JSON.stringify([value.format,value.version,value.cipher,value.kdf,value.iterations,value.revision,value.salt,value.iv]));
  return encoder.encode(`${value.format}|${value.version}|AES-256-GCM|PBKDF2-SHA256`);
}

function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64(); // native and much faster: a save must not freeze the page
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return btoa(text);
}
function unbase64(text, max) {
  if (typeof text !== 'string' || text.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('Format de sauvegarde invalide.');
  const raw = atob(text);
  if (raw.length > max) throw new Error('Sauvegarde trop volumineuse.');
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  if (base64(bytes) !== text) throw new Error('Encodage de sauvegarde invalide.');
  return bytes;
}
function validateEnvelope(value) {
  if (!value || !((value.format === FORMAT && value.version === 1) || (value.format === 'wolfguard-workspace' && [2,WORKSPACE_VERSION].includes(value.version))) || value.kdf !== 'PBKDF2-SHA256' || value.cipher !== 'AES-256-GCM' || value.iterations !== ITERATIONS || !Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error('Cette sauvegarde WolfGuard Web est invalide ou incompatible.');
  if (unbase64(value.salt, 16).length !== 16 || unbase64(value.iv, 12).length !== 12 || unbase64(value.data, MAX_BYTES).length < 16) throw new Error('Sauvegarde incomplète.');
  return {format: value.format, version: value.version, kdf: 'PBKDF2-SHA256', cipher: 'AES-256-GCM', iterations: ITERATIONS, revision: value.revision, salt: value.salt, iv: value.iv, data: value.data};
}
function checkPassword(password) {
  if (typeof password !== 'string' || password.length !== 8 || !/^[0-9]{8}$/.test(password)) throw new Error('Le code doit contenir exactement 8 chiffres de 0 à 9, sans lettre ni espace.');
}
async function deriveKey(password, salt) {
  const bytes = encoder.encode(password);
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS}, material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  } finally { bytes.fill(0); }
}
async function workspaceMaterial(password,salt){
  const input=encoder.encode(password);let raw;
  try{
    const source=await crypto.subtle.importKey('raw',input,'PBKDF2',false,['deriveBits']);
    raw=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},source,256));
    return {key:base64(raw),salt:base64(salt)};
  }finally{input.fill(0);raw?.fill(0);}
}
async function importWorkspaceMaterial(value){
  const raw=unbase64(value?.key,32),salt=unbase64(value?.salt,16);
  try{
    if(raw.length!==32||salt.length!==16)throw new Error('Clé de l’espace partagé invalide.');
    return {key:await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']),salt};
  }finally{raw.fill(0);}
}
async function seal(payload, key, salt, revision) {
  if (!(salt instanceof Uint8Array) || salt.length !== 16 || !Number.isSafeInteger(revision) || revision < 1) throw new Error('Paramètres de chiffrement invalides.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = encoder.encode(JSON.stringify(payload));
  const format = Array.isArray(payload.settings) ? {format:'wolfguard-workspace',version:WORKSPACE_VERSION} : {format:FORMAT,version:1};
  const header = {...format,cipher:'AES-256-GCM',kdf:'PBKDF2-SHA256',iterations:ITERATIONS,revision,salt:base64(salt),iv:base64(iv)};
  try {
    if (bytes.length > MAX_BYTES - 16) throw new Error('Espace trop volumineux (limite : 32 Mo).');
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad(header), tagLength: 128}, key, bytes));
    return {...header,data:base64(encrypted)};
  } finally { bytes.fill(0); }
}
async function open(envelope, password) {
  const value = validateEnvelope(envelope);
  const salt = unbase64(value.salt, 16);
  const key = await deriveKey(password, salt);
  return openWithKey(value, key, salt);
}
async function openWithKey(envelope, key, salt) {
  const value = validateEnvelope(envelope);
  if (!(salt instanceof Uint8Array) || salt.length !== 16 || base64(salt) !== value.salt || key.extractable !== false || key.algorithm?.name !== 'AES-GCM') {
    const error = new Error('La session ne correspond plus à cet espace.'); error.code = 'INVALID_ACCESS_CODE'; throw error;
  }
  let bytes;
  try {
    bytes = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: unbase64(value.iv, 12), additionalData: aad(value), tagLength: 128}, key, unbase64(value.data, MAX_BYTES)));
  } catch { const error = new Error('Code incorrect ou sauvegarde altérée.'); error.code = 'INVALID_ACCESS_CODE'; throw error; }
  try { return {payload: JSON.parse(decoder.decode(bytes)), key, salt, envelope: value}; }
  finally { bytes.fill(0); }
}
async function create(payload, password, revision = 1) {
  checkPassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  return {payload, key, salt, envelope: await seal(payload, key, salt, revision)};
}

function generateBackupKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),value=>value.toString(16).padStart(2,'0')).join('');
}
function isProtectedBackup(value) { return value?.format === 'wolfguard-backup'; }
function backupHeader(value) {
  if(!isProtectedBackup(value)||value.version!==1||value.cipher!=='AES-256-GCM')throw new Error('Format de sauvegarde protégée invalide.');
  if(unbase64(value.iv,12).length!==12||unbase64(value.data,MAX_BACKUP_BYTES).length<16)throw new Error('Sauvegarde protégée incomplète.');
  return {format:value.format,version:1,cipher:value.cipher,iv:value.iv,data:value.data};
}
function backupAAD(value) { return encoder.encode(JSON.stringify([value.format,value.version,value.cipher,value.iv])); }
async function backupKey(value) {
  if(typeof value!=='string'||value.length!==64||!/^[a-fA-F0-9]{64}$/.test(value))throw new Error('La clé de sauvegarde doit contenir ses 64 caractères.');
  const bytes=Uint8Array.from(value.match(/../g),part=>parseInt(part,16));
  try{return await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);}finally{bytes.fill(0);}
}
async function protectBackup(envelope,recoveryKey) {
  const value=validateEnvelope(envelope),key=await backupKey(recoveryKey);
  const header={format:'wolfguard-backup',version:1,cipher:'AES-256-GCM',iv:base64(crypto.getRandomValues(new Uint8Array(12)))};
  const bytes=encoder.encode(JSON.stringify(value));
  try{
    if(bytes.length>MAX_BACKUP_BYTES-16)throw new Error('Sauvegarde trop volumineuse.');
    return {...header,data:base64(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:unbase64(header.iv,12),additionalData:backupAAD(header),tagLength:128},key,bytes)))};
  }finally{bytes.fill(0);}
}
async function unprotectBackup(envelope,recoveryKey) {
  const value=backupHeader(envelope),key=await backupKey(recoveryKey);let bytes;
  try{bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(value.iv,12),additionalData:backupAAD(value),tagLength:128},key,unbase64(value.data,MAX_BACKUP_BYTES)));}
  catch{throw new Error('Clé de sauvegarde incorrecte ou fichier altéré.');}
  try{return validateEnvelope(JSON.parse(decoder.decode(bytes)));}finally{bytes.fill(0);}
}
function generatePassword(length = 24) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*-_+=';
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  let result = '';
  while (result.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(128))) {
      if (byte < limit) result += alphabet[byte % alphabet.length];
      if (result.length === length) break;
    }
  }
  return result;
}

return Object.freeze({ITERATIONS,WORKSPACE_VERSION,MAX_BYTES,MAX_BACKUP_BYTES,MAX_BACKUP_FILE_BYTES,validateEnvelope,checkPassword,deriveKey,workspaceMaterial,importWorkspaceMaterial,seal,open,openWithKey,create,generateBackupKey,isProtectedBackup,protectBackup,unprotectBackup,generatePassword});
})();
