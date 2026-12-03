import {readFileSync,writeFileSync} from 'node:fs';
import {passwordProof,deriveKey,decrypt} from '../public/editor-crypto.js';
import {verifier} from '../worker/index.js';
const password=readFileSync(0,'utf8').trimEnd(),envelope=JSON.parse(readFileSync('public/editor/locked.json','utf8'));
await decrypt(envelope,await deriveKey(password,envelope.kdf),'aans:editor:v1');
const values={AUTH_VERIFIER:await verifier(await passwordProof(password,envelope.kdf)),SESSION_SECRET:Array.from(crypto.getRandomValues(new Uint8Array(48)),x=>x.toString(16).padStart(2,'0')).join('')};
writeFileSync('.env.worker.json',JSON.stringify(values,null,2)+'\n',{mode:0o600});
console.log('Prepared ignored server secrets; the password was not saved.');
