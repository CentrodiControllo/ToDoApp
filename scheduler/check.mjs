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
let unsent=0;
for(const item of due){
 const id=Buffer.from(item.key).toString('base64url');
 if(!await read('reminder_delivery/'+id))unsent++;
}
console.log('Dry run: '+unsent+' pending reminders. No messages sent.');
