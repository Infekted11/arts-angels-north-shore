export function validateCards(value, draft=false) {
  if(value?.version!==1 || !Array.isArray(value.cards) || value.cards.length>5)
    throw new Error('You can have up to five homepage cards.');
  // Older drafts stored an editable fallback. The homepage now owns it.
  value.fallback = {"title": "Supporting the Arts at North Shore", "blurb": "Helping students thrive through music, theater, visual arts and more.", "photo": "/assets/480b4d75372f0c3ee2ea.jpeg"}; // Keep the existing publishing API compatible.
  for(const card of value.cards){
    if(typeof card?.title!=='string'||card.title.length>120||typeof card.blurb!=='string'||card.blurb.length>800||
       typeof card.photo!=='string'||(!draft&&(!card.title.trim()||!card.blurb.trim()))||
       !(/^\/(?:assets\/480b4d75372f0c3ee2ea\.jpeg|uploads\/cards\/[a-f0-9-]{36}\.jpg)$/.test(card.photo)||
         draft&&(!card.photo||/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(card.photo))))
      throw new Error('Each card needs a title, blurb and photo.');
  }
  return value;
}
