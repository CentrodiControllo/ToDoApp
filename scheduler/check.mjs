import {pending} from './schedule.mjs';
const project='centrodicontrollo-388ee';
const apiKey='AIzaSyBmhkKww3N-F4btREviYOcM2Z9mRuHLlcg';
const password=process.env.FIREBASE_SCHEDULER_PASSWORD;
if(!password) throw Error('Missing Firebase secret');
const login=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'scheduler@controlroom.example',password,returnSecureToken:true})});
if(!login.ok) throw Error('Firebase authentication failed: '+login.status);
const {idToken}=await login.json();
const base='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/';
const headers={Authorization:'Bearer '+idToken};
async function read(path){
 const r=await fetch(base+path,{headers});
 if(r.status===404)return null;
 if(!r.ok)throw Error('Firestore read failed: '+r.status);
 return r.json();
}
const queue=await read('reminder_queue/current');
const raw=queue?.fields?.payload?.stringValue;
if(!raw){console.log('No queue configured');process.exit(0);}
const state=JSON.parse(raw);
const due=pending(state);
const live=process.env.SCHEDULER_SEND==='true';
if(live && (!Array.isArray(state.alerts) || state.alerts.length!==1 || state.alerts[0].id!=='test001' || state.alerts[0].title!=='Promemoria di collaudo')) throw Error('Live test blocked: only the isolated test reminder is permitted');
const webhook=process.env.TEAMS_SCHEDULER_WEBHOOK;
if(live && !webhook)throw Error('Missing Teams secret');
let unsent=0;
async function write(id,status,create=false){
 const url=create?base+'reminder_delivery?documentId='+id:base+'reminder_delivery/'+id;
 const r=await fetch(url,{method:create?'POST':'PATCH',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({fields:{status:{stringValue:status},updatedAt:{timestampValue:new Date().toISOString()}}})});
 if(create&&r.status===409)return false;
 if(!r.ok)throw Error('Delivery record failed: '+r.status);
 return true;
}
for(const item of due){
 const id=Buffer.from(item.key).toString('base64url');
 if(await read('reminder_delivery/'+id))continue;
 unsent++;
 if(!live)continue;
 // Reserve before sending. Ambiguous failures require administrator review.
 if(!await write(id,'sending',true))continue;
 try {
   const response=await fetch(webhook,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({titolo:item.title,progetto:item.project}),signal:AbortSignal.timeout(20000),redirect:'error'});
   if(!response.ok)throw Error('Webhook rejected');
   await write(id,'accepted');
 } catch {
   await write(id,'review');
   throw Error('Delivery uncertain; administrator review required');
 }
}
console.log((live?'Live':'Dry run')+': '+unsent+' new pending reminders.');
