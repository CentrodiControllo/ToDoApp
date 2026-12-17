import {pending} from './schedule.mjs';
const project='centrodicontrollo-388ee';
const apiKey='AIzaSyBmhkKww3N-F4btREviYOcM2Z9mRuHLlcg';
const password=process.env.FIREBASE_SCHEDULER_PASSWORD;
if(!password) throw Error('Missing Firebase secret');
// Retry only the initial authentication, before reading or sending reminders.
async function authenticateFirebase(request, pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 const delays=[2000,5000];
 for(let attempt=0;attempt<=delays.length;attempt++){
   let response;
   try {
     response=await request();
   } catch {
     if(attempt===delays.length)throw Error('Firebase authentication failed: network error or timeout');
   }
   if(response?.ok)return response;
   if(response){
     const status=response.status;
     const retryable=status===408||status===429||(status>=500&&status<=599);
     if(!retryable||attempt===delays.length)throw Error('Firebase authentication failed: '+status);
     // Release the unsuccessful response without logging credentials or its body.
     if(response.body)void response.body.cancel().catch(()=>{});
   }
   console.warn('Firebase authentication temporarily unavailable ('+(response?.status??'network error or timeout')+'); retry '+(attempt+2)+'/3');
   await pause(delays[attempt]);
 }
}
const login=await authenticateFirebase(()=>fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'scheduler@controlroom.example',password,returnSecureToken:true}),signal:AbortSignal.timeout(15000)}));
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
async function linkedReminders(){
 const items=[];
 let token='';
 do {
   const url=base+'reminder_linked?pageSize=100'+(token?'&pageToken='+encodeURIComponent(token):'');
   const response=await fetch(url,{headers});
   if(!response.ok)throw Error('Linked reminder read failed: '+response.status);
   const page=await response.json();
   for(const doc of page.documents||[]){
     const item=JSON.parse(doc.fields.payload.stringValue);
     if(!item.archived && item.status!=='done' && ['todo','doing'].includes(item.status)) items.push({...item,projectId:'ps_linked_actions'});
   }
   token=page.nextPageToken||'';
 }while(token);
 return items;
}
const linked=await linkedReminders();
const due=pending({...state,alerts:[...(state.alerts||[]),...linked],projects:[...(state.projects||[]),{id:'ps_linked_actions',name:'ProblemSolvingApp'}]});
const testTitle='TEST CLOUD FINALE 1412';
const live=process.env.SCHEDULER_SEND==='production' && state.enabled===true;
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
await write('_heartbeat','checking');
for(const item of due){
 const id=Buffer.from(item.key).toString('base64url');
 if(await read('reminder_delivery/'+id))continue;
 unsent++;
 if(!live || item.title===testTitle)continue;
 // Reserve before sending. Ambiguous failures require administrator review.
 const fresh=await read('reminder_queue/current');
 const current=JSON.parse(fresh?.fields?.payload?.stringValue||'{}');
 if(current.enabled!==true)break;
 const currentLinked=await linkedReminders();
 const stillDue=pending({...current,alerts:[...(current.alerts||[]),...currentLinked],projects:[...(current.projects||[]),{id:'ps_linked_actions',name:'ProblemSolvingApp'}]});
 if(!stillDue.some(a=>a.key===item.key&&a.time===item.time&&a.title===item.title&&a.project===item.project))continue;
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
await write('_heartbeat','checked');
console.log((live?'Live':'Dry run')+': '+unsent+' new pending reminders.');
