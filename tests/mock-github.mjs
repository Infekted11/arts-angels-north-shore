import {createHash} from 'node:crypto';
export class MockGitHub {
  constructor(seed){this.blobs=new Map();this.trees=new Map();this.commits=new Map();this.counter=0;const files=new Map(seed.map(p=>[`posts/${p.source}`,this.blob(p.source.endsWith('.json')?JSON.stringify(p):'source')]));this.head=this.commit(this.tree(files));}
  blob(content){const sha=createHash('sha1').update(content).digest('hex');this.blobs.set(sha,content);return sha;}
  tree(files){const sha=`tree-${this.counter++}`;this.trees.set(sha,new Map(files));return sha;}
  commit(tree){const sha=`commit-${this.counter++}`;this.commits.set(sha,tree);return sha;}
  files(){return this.trees.get(this.commits.get(this.head));}
  async handle(url,options={}){
    const path=new URL(url).pathname.replace('/repos/Infekted11/arts-angels-north-shore','');
    const method=options.method||'GET',body=options.body?JSON.parse(typeof options.body==='string'?options.body:await new Response(options.body).text()):null;
    const headers=new Headers(options.headers);
    if(headers.get('authorization')!=='Bearer test-token')return Response.json({message:'Unauthorized'},{status:401});
    let data;
    if(path==='/dispatches'&&method==='POST'){this.dispatches=(this.dispatches||0)+1;return new Response(null,{status:204});}
    if(path==='/git/ref/heads/main')data={object:{sha:this.head}};
    else if(path.startsWith('/git/commits/')&&method==='GET')data={tree:{sha:this.commits.get(path.split('/').pop())}};
    else if(path.startsWith('/git/trees/')&&method==='GET')data={truncated:false,tree:[...this.trees.get(path.split('/').pop())].map(([path,sha])=>({path,sha,type:'blob'}))};
    else if(path.startsWith('/git/blobs/')&&method==='GET')data={content:Buffer.from(this.blobs.get(path.split('/').pop())).toString('base64'),encoding:'base64'};
    else if(path==='/git/blobs'&&method==='POST')data={sha:this.blob(Buffer.from(body.content,body.encoding==='utf-8'?'utf8':'base64'))};
    else if(path==='/git/trees'&&method==='POST'){
      const files=new Map(this.trees.get(body.base_tree));for(const file of body.tree){if(file.sha)files.set(file.path,file.sha);else files.delete(file.path);}data={sha:this.tree(files)};
    }else if(path==='/git/commits'&&method==='POST')data={sha:this.commit(body.tree)};
    else if(path==='/git/refs/heads/main'&&method==='PATCH'){this.head=body.sha;data={object:{sha:this.head}};}
    else return Response.json({message:`Unhandled mock ${method} ${path}`},{status:500});
    return Response.json(data);
  }
}
