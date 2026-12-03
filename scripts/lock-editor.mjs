// Run manually when changing editor/workspace.html. Password is read only from stdin.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {deriveKey,encrypt,decrypt,toBase64} from '../public/editor-crypto.js';
const password=readFileSync(0,'utf8').trimEnd();
if(!password)throw new Error('Supply the editor password on stdin.');
const kdf=existsSync('public/editor/locked.json')?JSON.parse(readFileSync('public/editor/locked.json','utf8')).kdf:{name:'PBKDF2',iterations:600000,salt:toBase64(crypto.getRandomValues(new Uint8Array(32)))};
const key=await deriveKey(password,kdf);
if(existsSync('public/editor/locked.json'))await decrypt(JSON.parse(readFileSync('public/editor/locked.json','utf8')),key,'aans:editor:v1');
const envelope=await encrypt(readFileSync('editor/workspace.html','utf8'),key,'aans:editor:v1');
writeFileSync('public/editor/locked.json',JSON.stringify({...envelope,kdf})+'\n');
console.log('Encrypted editor updated.');
