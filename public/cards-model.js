export function validateCards(value, draft=false) {
  if(value?.version!==1 || !Array.isArray(value.cards) || value.cards.length>5)
    throw new Error('You can have up to five homepage cards.');
  for(const card of [...value.cards,value.fallback]){
    if(typeof card?.title!=='string'||card.title.length>120||typeof card.blurb!=='string'||card.blurb.length>800||
       typeof card.photo!=='string'||(!draft&&(!card.title.trim()||!card.blurb.trim()))||
       !(/^\/(?:assets\/b7f88a4da27add239b02\.jpeg|uploads\/cards\/[a-f0-9-]{36}\.jpg)$/.test(card.photo)||
         draft&&(!card.photo||/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(card.photo))))
      throw new Error('Each card needs a title, blurb and photo. Check the default card too.');
  }
  return value;
}
