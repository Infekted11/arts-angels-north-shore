// Retained for the previous Worker backend and its regression tests.
import {Posts} from './posts.js';
export const REPO='Infekted11/arts-angels-north-shore';
export class GitHubPosts extends Posts {
  constructor(options){super({...options,endpoint:options.endpoint||'https://arts-angels-editor.artsangelsnorthshore.workers.dev',sessionHeaders:session=>({Authorization:`Bearer ${session}`})});}
}
