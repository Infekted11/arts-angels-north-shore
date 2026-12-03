import {Posts} from './posts.js';
import {EDITOR_API,EDITOR_PUBLIC_KEY} from '../public/editor-api.js';
export class SupabasePosts extends Posts {
  constructor(options){super({...options,endpoint:options.endpoint||EDITOR_API,sessionHeaders:session=>({Authorization:`Bearer ${EDITOR_PUBLIC_KEY}`,apikey:EDITOR_PUBLIC_KEY,'X-Editor-Session':session})});}
}
