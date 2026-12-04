import {createWorker,verifier,createSession} from '../worker/index.js';
import {MockGitHub} from './mock-github.mjs';
export async function mockWorker(seed,proof='a'.repeat(64)){
  const github=new MockGitHub(seed);
  const env={AUTH_VERIFIER:await verifier(proof),SESSION_SECRET:'test-session-secret-long-enough',GITHUB_TOKEN:'test-token',ENVIRONMENT:'test',LOGIN_LIMITER:{limit:async()=>({success:true})}};
  const worker=createWorker((url,options)=>github.handle(url,options));
  const session=await createSession(env.SESSION_SECRET);
  const fetcher=(url,options={})=>{const headers=new Headers(options.headers);headers.set('Origin','http://localhost:4173');if(typeof options.body==='string')headers.set('Content-Length',String(new TextEncoder().encode(options.body).length));return worker.fetch(new Request(url,{...options,headers}),env);};
  return {github,env,worker,session,fetcher};
}
