const encoder=new TextEncoder(),decoder=new TextDecoder();
export const toBase64=bytes=>{if(bytes.toBase64)return bytes.toBase64();let value='';for(let i=0;i<bytes.length;i+=32768)value+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(value);};
export const fromBase64=value=>{if(Uint8Array.fromBase64)return Uint8Array.fromBase64(value);const binary=atob(value),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;};
export async function deriveKey(password,kdf){
  if(kdf.name!=='PBKDF2'||kdf.iterations!==600000)throw new Error('Unsupported editor encryption.');
  const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:fromBase64(kdf.salt),iterations:kdf.iterations},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function encrypt(value,key,context){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(context)},key,encoder.encode(JSON.stringify(value)));
  return {version:1,iv:toBase64(iv),data:toBase64(new Uint8Array(data))};
}
export async function decrypt(envelope,key,context){
  if(envelope.version!==1)throw new Error('Unsupported encrypted file.');
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromBase64(envelope.iv),additionalData:encoder.encode(context)},key,fromBase64(envelope.data));
  return JSON.parse(decoder.decode(data));
}
// A separate salt keeps the server sign-in proof independent of draft encryption.
export async function passwordProof(password,kdf){
  if(kdf.name!=='PBKDF2'||kdf.iterations!==600000)throw new Error('Unsupported editor encryption.');
  const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const salt=new Uint8Array([...fromBase64(kdf.salt),...encoder.encode(':aans:password-login:v1')]);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:kdf.iterations},material,256);
  return Array.from(new Uint8Array(bits),x=>x.toString(16).padStart(2,'0')).join('');
}
