import {validateMeetings, pastMeetings} from './meetings-model.js';
const holder=document.getElementById('past-meetings-list');
if(holder){
  const base=new URL('./',import.meta.url);
  let published=[],events=[];
  function render(){
    const meetings=pastMeetings(published.map(meeting=>{
      const live=events.find(event=>event.id===meeting.event.id);
      return live?{...meeting,event:live}:meeting;
    }));
    holder.replaceChildren();
    if(!meetings.length){const empty=document.createElement('p');empty.textContent='Published meeting slides will appear here after each meeting.';holder.append(empty);return;}
    for(const meeting of meetings){
      const article=document.createElement('article');article.className='past-meeting';
      const title=document.createElement('h3');title.textContent=meeting.title;
      const date=document.createElement('p');date.className='past-meeting-date';date.textContent=window.artsCalendarFeed.when(meeting.event);
      article.append(title,date);
      if(meeting.description){const summary=document.createElement('p');summary.className='past-meeting-summary';summary.textContent=meeting.description;article.append(summary);}
      const links=document.createElement('div');links.className='past-meeting-links';
      if(meeting.slides){const slides=document.createElement('a');slides.className='arrow-link';slides.href=new URL(meeting.slides.url.slice(1),base).href;slides.textContent='View meeting slides';slides.target='_blank';slides.rel='noopener';links.append(slides);}
      const event=document.createElement('a');event.className='arrow-link';event.href=window.artsEventDetails.shareURL(meeting.event)||meeting.event.url;event.textContent='View meeting event';links.append(event);article.append(links);holder.append(article);
    }
  }
  try{
    const response=await fetch(new URL('meetings.json',base),{cache:'no-store'});
    if(!response.ok)throw new Error('Unavailable');
    published=validateMeetings(await response.json()).meetings;
    render();
    window.artsCalendarFeed.subscribe(data=>{events=data.events;render();});
  }catch{
    holder.replaceChildren();const error=document.createElement('p');error.setAttribute('role','status');error.textContent='Past meetings are unavailable. Please try again later.';holder.append(error);
  }
}
