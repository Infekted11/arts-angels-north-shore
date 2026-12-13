const FILE_ICON='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8 13h8M8 17h6"/></svg>';
const TRASH_ICON='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg>';
import {POST_FILE_BYTES} from './post-limits.js';
const fileURL=value=>/^(?:data:(?:image\/|application\/|text\/)|.*\/uploads\/)/i.test(value||'');
const attachmentTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',pdf:'application/pdf',txt:'text/plain',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
export function attachmentType(file){
  if(!file||file.size>POST_FILE_BYTES)throw new Error('Choose an image, PDF, text or Word file of 20 MB or less.');
  if(!file.size)throw new Error('This file is empty. Choose a file with contents.');
  const supplied=(file.type||'').toLowerCase().split(';')[0].trim();
  const type=Object.values(attachmentTypes).includes(supplied)?supplied:
    ['', 'application/octet-stream','application/x-pdf'].includes(supplied)?attachmentTypes[file.name?.split('.').pop().toLowerCase()]:null;
  if(!type)throw new Error('Choose a PNG, JPEG, GIF, WebP, PDF, text or Word (.docx) file.');
  return type;
}
export function attachmentLink(doc,url,name){
  const link=doc.createElement('a');link.className='post-attachment';link.setAttribute('href',url);link.textContent=name;return link;
}
export function serializeAttachments(root){
  for(const wrapper of root.querySelectorAll('.editor-attachment')){
    const link=wrapper.querySelector('a[href]');
    if(!link){wrapper.remove();continue;}
    wrapper.replaceWith(attachmentLink(root.ownerDocument,link.getAttribute('href'),wrapper.querySelector('.attachment-name')?.textContent||link.textContent));
  }
}
export function hydrateAttachments(root){
  const doc=root.ownerDocument;
  // Previous image uploads become file attachments when opened for editing.
  for(const image of root.querySelectorAll('img[src]')){
    if(!fileURL(image.getAttribute('src')))continue;
    image.replaceWith(attachmentLink(doc,image.getAttribute('src'),image.getAttribute('alt')||'Image attachment'));
  }
  for(const link of root.querySelectorAll('a[href]')){
    if(link.closest('.editor-attachment')||(!link.classList.contains('post-attachment')&&!fileURL(link.getAttribute('href'))&&!/\.(?:pdf|docx?|txt)(?:[?#]|$)/i.test(link.getAttribute('href'))))continue;
    const name=link.textContent||'Attachment',url=link.getAttribute('href');
    for(const frame of root.querySelectorAll('iframe[src]'))if(frame.getAttribute('src')===url)frame.remove();
    link.className='post-attachment';link.replaceChildren();
    const icon=doc.createElement('span');icon.className='attachment-icon';icon.innerHTML=FILE_ICON;icon.setAttribute('aria-hidden','true');
    const label=doc.createElement('span');label.className='attachment-name';label.textContent=name;
    link.append(icon,label);link.setAttribute('download',name);link.setAttribute('target','_blank');link.setAttribute('rel','noopener noreferrer');
    const wrapper=doc.createElement('span');wrapper.className='editor-attachment';wrapper.setAttribute('contenteditable','false');
    const remove=doc.createElement('button');remove.type='button';remove.className='remove-attachment';remove.setAttribute('aria-label',`Remove ${name}`);remove.title=`Remove ${name}`;remove.innerHTML=TRASH_ICON;
    link.replaceWith(wrapper);wrapper.append(link,remove);
  }
}
export function normalizeLinkURL(value){
  let url=value.trim();
  if(!url||/[\u0000-\u001f\u007f]/.test(url)||url.startsWith('//')||url.includes('\\'))throw new Error('Enter a website address, email address, or a site path such as /calendar/.');
  if(url.startsWith('#')||url.startsWith('/'))return url;
  if(/^[^\s@:/?#]+@[^\s@:/?#]+\.[^\s@:/?#]+$/.test(url))url='mailto:'+url;
  else if(!/^[a-z][a-z\d+.-]*:/i.test(url))url='https://'+url;
  const parsed=new URL(url);
  if(!['https:','http:','mailto:','tel:'].includes(parsed.protocol)||(['http:','https:'].includes(parsed.protocol)&&(!parsed.hostname||parsed.username||parsed.password)))throw new Error('Use an https, http, email, phone, or internal link.');
  return parsed.href;
}
