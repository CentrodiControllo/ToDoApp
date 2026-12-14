// Pure scheduling logic. No network or credentials.
export function reminderTime(al, settings={}) {
  const civil=date=>Date.parse(date+'T00:00:00Z')/86400000;
  const monday=date=>{const n=civil(date);return n-((n+3)%7+7)%7;};
  let shift=settings.shift==='afternoon'?'afternoon':'morning';
  if(settings.autoShift && Number.isFinite(civil(settings.shiftAnchor))) {
    const diff=Math.round((monday(al.nextDate)-monday(settings.shiftAnchor))/7);
    if(Math.abs(diff%2)===1) shift=shift==='morning'?'afternoon':'morning';
  }
  return (al.timeMode==='shift'?(shift==='morning'?al.morningTime:al.afternoonTime):null)||al.time||'08:30';
}
export function romeClock(now=new Date()) {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
}
export function pending(state, sent={}, now=new Date()) {
  const clock=romeClock(now);
  return (Array.isArray(state.alerts)?state.alerts:[]).flatMap(al=>{
    const time=reminderTime(al,state.settings);
    if(typeof al.id!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(al.nextDate)||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)||!al.title) return [];
    const key=al.id+':'+al.nextDate;
    if(Object.hasOwn(sent,key)||al.nextDate+'T'+time>clock)return [];
    return [{key,id:al.id,date:al.nextDate,time,title:al.title,project:al.projectId==='__other__'?'Altro':state.projects?.find(p=>p.id===al.projectId)?.name||'Generale'}];
  });
}
