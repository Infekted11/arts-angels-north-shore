import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname} from 'node:path';
const root=resolve('_site');
const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.ttf':'font/ttf','.woff2':'font/woff2','.webp':'image/webp','.svg':'image/svg+xml','.gif':'image/gif','.png':'image/png','.jpg':'image/jpeg','.pdf':'application/pdf'};
createServer((req,res)=>{
  try{
    let path=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/arts-angels-north-shore(?=\/|$)/,'')||'/';
    let target=resolve(root,'.'+path);
    if(!target.startsWith(root+'/')&&target!==root)throw new Error('Invalid path');
    if(statSync(target).isDirectory())target=resolve(target,'index.html');
    const content=readFileSync(target);res.writeHead(200,{'Content-Type':types[extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(content);
  }catch{res.writeHead(404);res.end('Not found');}
}).listen(4173,'127.0.0.1',()=>console.log('Preview: http://localhost:4173/arts-angels-north-shore/editor/'));
