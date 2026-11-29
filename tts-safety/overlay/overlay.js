import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js';
import {getDatabase,ref,onChildAdded} from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js';
const params=new URLSearchParams(location.hash.slice(1)),token=params.get('token'),card=document.getElementById('speech'),api='https://api.scriptnovaa.com';
if(!token||!/^[a-f0-9]{64}$/.test(token)){document.body.textContent='Invalid Nebula overlay link.';throw new Error('invalid overlay link');}
let queue=Promise.resolve(),voice={},lastError='';const claimId=crypto.randomUUID().replaceAll('-',''),seenEvents=new Set();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function show(message){card.textContent=message;card.classList.add('show');}
async function heartbeat(state='ready',eventId=null,result=null,error=null){
 const response=await fetch(api+'/v1/tts/overlay/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,state,...(eventId?{eventId}:{}),...(result?{result}:{}),...(error?{error:String(error).slice(0,120)}:{})})});
 if(!response.ok)throw new Error('The overlay connection expired or could not report its status.');
 const data=await response.json();if(data.voice)voice=data.voice;return data;
}
async function availableVoices(synth){
 let list=synth.getVoices();if(list.length)return list;
 await new Promise(resolve=>{const finish=()=>{clearTimeout(timer);synth.removeEventListener('voiceschanged',finish);resolve();},timer=setTimeout(finish,2500);synth.addEventListener('voiceschanged',finish,{once:true});});
 return synth.getVoices();
}
function speakOnce(synth,text,voiceChoice,rate,volume){
 return new Promise(resolve=>{
  const utterance=new SpeechSynthesisUtterance(text);if(voiceChoice){utterance.voice=voiceChoice;utterance.lang=voiceChoice.lang;}
  utterance.rate=rate;utterance.volume=volume;let finished=false;
  let started=false;
  const done=(ok,reason='')=>{if(finished)return;finished=true;clearTimeout(timer);resolve({ok,reason,started});};
  utterance.onstart=()=>{started=true;try{synth.resume();}catch{}};
  utterance.onend=()=>done(true);
  utterance.onerror=event=>done(false,event.error||'speech-error');
  const timer=setTimeout(()=>{try{synth.cancel();}catch{}done(false,'speech-timeout');},Math.min(30000,Math.max(7000,text.length*125)));
  try{synth.cancel();synth.resume();synth.speak(utterance);}catch{done(false,'speech-unavailable');}
 });
}
async function speakWithFallback(synth,text,settings){
 const voices=await availableVoices(synth),selected=voices.find(v=>settings.voiceURI&&v.voiceURI===settings.voiceURI)||(settings.voiceName&&voices.find(v=>v.name===settings.voiceName&&(!settings.voiceLang||v.lang===settings.voiceLang))),sameLanguage=settings.voiceLang&&voices.find(v=>v.lang.toLowerCase()===settings.voiceLang.toLowerCase()&&v!==selected),choices=[];
 if(selected)choices.push(selected);if(sameLanguage&&sameLanguage!==selected)choices.push(sameLanguage);choices.push(null);
 const rate=Math.min(1.5,Math.max(.6,Number(settings.voiceRate)||1)),volume=Math.min(1,Math.max(0,Number.isFinite(settings.voiceVolume)?settings.voiceVolume:1));
 if(volume===0)return {ok:false,reason:'The saved overlay volume is 0%. Raise it in Settings → TTS.'};
 let reason='speech-unavailable';for(const choice of choices){const result=await speakOnce(synth,text,choice,rate,volume);if(result.ok)return result;reason=result.reason||reason;if(result.started)return result;}
 return {ok:false,reason,started:false};
}
try{
 const configResponse=await fetch(api+'/v1/tts/overlay/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});if(!configResponse.ok)throw new Error('The overlay link expired or was revoked.');
 const {firebase,voice:initialVoice={}}=await configResponse.json();voice=initialVoice;
 const app=initializeApp(firebase,'nebula-tts-'+token.slice(0,8)),db=getDatabase(app);
 await heartbeat('ready').catch(error=>{lastError=error.message;});
 const heartbeatTimer=setInterval(()=>heartbeat('ready').catch(error=>{lastError=error.message;}),20000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)heartbeat('ready').catch(()=>{});});
 window.addEventListener('beforeunload',()=>clearInterval(heartbeatTimer),{once:true});
 onChildAdded(ref(db,'nebulaTtsOverlay/v1/'+token+'/queue'),snapshot=>{
  const item=snapshot.val();if(!item||item.expiresAt<=Date.now()||typeof item.text!=='string'||seenEvents.has(snapshot.key))return;seenEvents.add(snapshot.key);if(seenEvents.size>500)seenEvents.delete(seenEvents.values().next().value);
  queue=queue.then(async()=>{
   if(item.expiresAt<=Date.now())return;
   const claimResponse=await fetch(api+'/v1/tts/overlay/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,eventId:snapshot.key,claimId})});
   if(!claimResponse.ok)throw new Error('Could not claim this message for one-time playback.');const claim=await claimResponse.json();if(claim.claimed!==true)return;
   card.classList.remove('show');show(item.text);
   let result={ok:false,reason:'speech-unavailable'};
   try{
    await heartbeat('speaking',snapshot.key);
    const synth=window.speechSynthesis;
    if(!synth||typeof SpeechSynthesisUtterance==='undefined')throw new Error('Speech is not supported by this browser source.');
    result=await speakWithFallback(synth,item.text,voice);
   }catch(error){result={ok:false,reason:error.message||'speech-unavailable'};}
   try{await fetch(api+'/v1/tts/overlay/ack',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,eventId:snapshot.key,claimId,played:result.ok,error:result.ok?'':result.reason})});}catch{}
   if(result.ok){card.classList.remove('show');await heartbeat('ready',snapshot.key,'played').catch(()=>{});}
   else{lastError=result.reason;show('Voice could not play. '+result.reason+' Check that this browser source is in the active LIVE Studio scene and its audio is enabled.');await heartbeat('error',snapshot.key,'failed',result.reason).catch(()=>{});await wait(6500);card.classList.remove('show');}
  }).catch(error=>{lastError=error?.message||'overlay-error';});
 });
}catch(error){show(error.message||'Nebula voice overlay unavailable.');}
