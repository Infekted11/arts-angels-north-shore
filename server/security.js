const encoder=new TextEncoder();
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
const base64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
const unbase64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export async function verifier(proof){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(proof))));}
export const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
async function hmacKey(secret){return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
export async function createSession(secret,now=Date.now()){
  const value=`${now+60*60*1000}.${hex(crypto.getRandomValues(new Uint8Array(24)))}`;
  return `${value}.${base64(new Uint8Array(await crypto.subtle.sign('HMAC',await hmacKey(secret),encoder.encode(value))))}`;
}
export async function verifySession(token,secret,now=Date.now()){
  if(!secret||typeof token!=='string')return false;
  const [expires,nonce,signature,...extra]=token.split('.');
  if(extra.length||!/^\d+$/.test(expires)||!/^[a-f0-9]{48}$/.test(nonce||'')||Number(expires)<=now||Number(expires)>now+60*60*1000)return false;
  try{return await crypto.subtle.verify('HMAC',await hmacKey(secret),unbase64(signature),encoder.encode(`${expires}.${nonce}`));}catch{return false;}
}
function allowedPath(path,content){
  if(typeof path!=='string')return false;
  if(/^drafts\/[a-zA-Z0-9_-]{1,160}\.json$/.test(path))return true;
  if(/^posts\/[a-zA-Z0-9_-]{1,160}\.json$/.test(path))return true;
  if(/^posts\/[a-zA-Z0-9_-]{1,160}\.md$/.test(path))return content===null;
  return /^public\/uploads\/[a-zA-Z0-9_-]{1,160}\/[a-f0-9-]{36}\.(png|jpg|jpeg|gif|webp|pdf|txt|docx)$/.test(path);
}
export function validateChanges(changes,expected){
  if(!Array.isArray(changes)||!changes.length||changes.length>30||!expected||typeof expected!=='object'||Array.isArray(expected))throw new Error('Invalid changes.');
  const seen=new Set();
  for(const change of changes){
    if(!change||!allowedPath(change.path,change.content)||seen.has(change.path))throw new Error('Only blog posts, encrypted drafts and post attachments can be changed.');
    seen.add(change.path);
    if(!Object.hasOwn(expected,change.path))throw new Error('A revision is required for every changed file.');
    if(change.content===null)continue;
    if(typeof change.content!=='string'||change.content.length>17000000||!/^[A-Za-z0-9+/]*={0,2}$/.test(change.content))throw new Error('Invalid file contents.');
    if(change.path.endsWith('.json')){
      let value;try{value=JSON.parse(new TextDecoder().decode(unbase64(change.content)));}catch{throw new Error('Invalid JSON file.');}
      if(change.path.startsWith('drafts/')){
        if(value.version!==1||typeof value.iv!=='string'||unbase64(value.iv).length!==12||typeof value.data!=='string'||value.data.length<24||!/^[A-Za-z0-9+/]+={0,2}$/.test(value.data))throw new Error('Drafts must be encrypted.');
      }else{
        const id=change.path.slice(6,-5);
        if(value.id!==id)throw new Error('Post identity does not match its filename.');
        if(value.unpublished===true||value.deleted===true)continue;
        if(typeof value.title!=='string'||!value.title.trim()||value.title.length>250||typeof value.body!=='string'||/(?:src|href)=["']data:/i.test(value.body)||typeof value.url!=='string'||!/^\/[0-9]{4}\/(?:[a-zA-Z0-9_-]+\/)+$/.test(value.url)||!/^\d{4}-\d{2}-\d{2}$/.test(value.date||''))throw new Error('Invalid published post.');
      }
    }
  }
  for(const [path,sha] of Object.entries(expected))if(!allowedPath(path,null)||!(sha===null||typeof sha==='string'&&/^[a-f0-9]{40}$/.test(sha)))throw new Error('Invalid file revision.');
}
