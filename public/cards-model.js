export function validateCards(value, draft=false) {
  if(value?.version!==1 || !Array.isArray(value.cards) || value.cards.length>5)
    throw new Error('You can have up to five homepage cards.');
  const fallback=value.fallback;
  // Older drafts used the introduction below the banner as their default.
  if(fallback?.photo==='/assets/b7f88a4da27add239b02.jpeg')
    fallback.photo='/assets/480b4d75372f0c3ee2ea.jpeg';
  if(fallback?.blurb?.startsWith?.('The Arts Angels at North Shore is a district-wide nonprofit organization dedicated to supporting,') && fallback.blurb.endsWith('every child’s education.'))
    fallback.blurb='';
  for(const card of [...value.cards,value.fallback]){
    if(typeof card?.title!=='string'||card.title.length>120||typeof card.blurb!=='string'||card.blurb.length>800||
       typeof card.photo!=='string'||(!draft&&(!card.title.trim()||(card!==fallback&&!card.blurb.trim())))||
       !(/^\/(?:assets\/480b4d75372f0c3ee2ea\.jpeg|uploads\/cards\/[a-f0-9-]{36}\.jpg)$/.test(card.photo)||
         draft&&(!card.photo||/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(card.photo))))
      throw new Error('Each card needs a title, blurb and photo. Check the default card too.');
  }
  return value;
}
