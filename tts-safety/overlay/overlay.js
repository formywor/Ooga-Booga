import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js';
import {getDatabase,ref,onChildAdded} from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-database.js';
import {createSpeechFallbackPlan,voiceForQueuedMessage} from './speech-fallback.mjs?v=voice-live-settings-1';
const params=new URLSearchParams(location.hash.slice(1)),token=params.get('token'),outputMode=new URLSearchParams(location.search).get('output')==='browser'?'browser':'studio',card=document.getElementById('speech'),api='https://api.scriptnovaa.com';
if(!token||!/^[a-f0-9]{64}$/.test(token)){document.body.textContent='Invalid Nebula overlay link.';throw new Error('invalid overlay link');}
let queue=Promise.resolve(),voice={},lastError='',browserSpeechEnabled=outputMode!=='browser',enableBrowserSpeech;const browserSpeechReady=new Promise(resolve=>enableBrowserSpeech=resolve),onlineVoiceCooldowns=new Map(),claimId=crypto.randomUUID().replaceAll('-',''),seenEvents=new Set();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function show(message){card.textContent=message;card.classList.add('show');}
if(outputMode==='browser'){document.body.classList.add('browser-player');const button=document.getElementById('browser-speech-start'),status=document.getElementById('browser-speech-status');button?.addEventListener('click',()=>{try{window.speechSynthesis?.resume();}catch{}browserSpeechEnabled=true;enableBrowserSpeech();button.disabled=true;button.textContent='Browser speech is on';if(status)status.textContent='Ready. Keep this tab open while you stream.';heartbeat('ready').catch(error=>{lastError=error.message;});});}
async function heartbeat(state='ready',eventId=null,result=null,error=null){
 const readyToSpeak=outputMode!=='browser'||browserSpeechEnabled;
 const response=await fetch(api+'/v1/tts/overlay/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,state,outputMode,readyToSpeak,...(eventId?{eventId}:{}),...(result?{result}:{}),...(error?{error:String(error).slice(0,120)}:{})})});
 if(!response.ok)throw new Error('The overlay connection expired or could not report its status.');
 const data=await response.json();if(data.voice)voice=data.voice;return data;
}
async function availableVoices(synth,preference){
 const matches=list=>list.some(v=>(preference?.voiceURI&&v.voiceURI===preference.voiceURI)||(preference?.voiceName&&v.name.toLowerCase()===preference.voiceName.toLowerCase()&&(!preference.voiceLang||v.lang.toLowerCase()===preference.voiceLang.toLowerCase())));
 let list=synth.getVoices();if(list.length&&(!preference?.voiceName||matches(list)))return list;
 await new Promise(resolve=>{let settled=false;const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);synth.removeEventListener('voiceschanged',changed);resolve();},changed=()=>{if(matches(synth.getVoices()))finish();},timer=setTimeout(finish,list.length?1200:3000);synth.addEventListener('voiceschanged',changed);});
 return synth.getVoices();
}
function speakOnce(synth,text,voiceChoice,rate,volume,language='en-US'){
 return new Promise(resolve=>{
  const utterance=new SpeechSynthesisUtterance(text);utterance.lang=voiceChoice?.lang||language;if(voiceChoice)utterance.voice=voiceChoice;
  utterance.rate=rate;utterance.volume=volume;let finished=false;
  let started=false;
  const retryableErrors=new Set(['voice-unavailable','language-unavailable','synthesis-unavailable','synthesis-failed','audio-busy','interrupted','canceled']);
  const done=(ok,reason='')=>{if(finished)return;finished=true;clearTimeout(timer);resolve({ok,reason,started,retryable:retryableErrors.has(reason),voiceName:voiceChoice?.name||'Automatic · browser default'});};
  utterance.onstart=()=>{started=true;try{synth.resume();}catch{}};
  utterance.onend=()=>done(true);
  utterance.onerror=event=>done(false,event.error||'speech-error');
  const timer=setTimeout(()=>{try{synth.cancel();}catch{}done(false,'speech-timeout');},Math.min(90000,Math.max(12000,text.length*260/Math.max(.6,rate))));
  (async()=>{try{synth.cancel();await wait(90);synth.resume();synth.speak(utterance);}catch{done(false,'speech-unavailable');}})();
 });
}
async function speakHosted(text,prefs,controls,eventId,eventClaimId){
 const response=await fetch(api+'/v1/tts/overlay/synthesize',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,eventId,claimId:eventClaimId,text,voice:prefs.voiceURI})});
 if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.code||'online-voice-unavailable');}
 const url=URL.createObjectURL(await response.blob()),player=new Audio(url),volume=Math.min(1,Math.max(0,Number.isFinite(controls.voiceVolume)?controls.voiceVolume:1)),rate=Math.min(1.5,Math.max(.6,Number(controls.voiceRate)||1));player.volume=volume;player.playbackRate=rate;
 return await new Promise(resolve=>{let done=false;const finish=(ok,reason='')=>{if(done)return;done=true;clearTimeout(timer);player.onended=null;player.onerror=null;URL.revokeObjectURL(url);resolve({ok,reason,started:ok,voiceName:prefs.voiceName||'Nebula online voice'});},timer=setTimeout(()=>{player.pause();finish(false,'online-voice-timeout');},Math.min(30000,Math.max(7000,text.length*180)));player.onended=()=>finish(true);player.onerror=()=>finish(false,'online-voice-playback-failed');player.play().catch(error=>finish(false,error?.name==='NotAllowedError'?'audio-playback-blocked':'online-voice-playback-failed'));});
}
async function speakWithFallback(synth,text,settings,globalSettings=null,eventId='',eventClaimId=''){
 const controls=globalSettings||settings,allowBrowserBackup=settings?.browserSpeechBackup!==false&&globalSettings?.browserSpeechBackup!==false,preferred=settings||globalSettings,hasLocalPreference=!!preferred&&!preferred.voiceURI?.startsWith('nebula-hosted:')&&!!(preferred.voiceURI||preferred.voiceName),remotePrefs=hasLocalPreference?[]:[preferred,globalSettings],remoteTried=new Set();let remoteReason='';
 for(const prefs of remotePrefs)if(prefs?.voiceURI?.startsWith('nebula-hosted:')&&!remoteTried.has(prefs.voiceURI)){remoteTried.add(prefs.voiceURI);if((onlineVoiceCooldowns.get(prefs.voiceURI)||0)>Date.now()){remoteReason='online voice is temporarily paused after a failed request';continue;}try{const result=await speakHosted(text,prefs,controls,eventId,eventClaimId);onlineVoiceCooldowns.delete(prefs.voiceURI);return result;}catch(error){onlineVoiceCooldowns.set(prefs.voiceURI,Date.now()+180000);remoteReason=error.message||'online-voice-unavailable';}}
 const hostedSelected=remoteTried.size>0||preferred?.voiceURI?.startsWith('nebula-hosted:');
 if(!allowBrowserBackup&&hostedSelected)return {ok:false,reason:remoteReason||'Browser speech backup is turned off in Settings → TikTok LIVE TTS.',started:false};
 if(!synth||typeof SpeechSynthesisUtterance==='undefined')return {ok:false,reason:remoteReason||'Speech is not supported by this browser source. Choose a Nebula online voice or use a browser source with speech support.',started:false};
 const browserPreference=hostedSelected?globalSettings:preferred,voices=await availableVoices(synth,browserPreference),choices=createSpeechFallbackPlan(voices,browserPreference,allowBrowserBackup);
 if(!choices.length)return {ok:false,reason:'The selected voice is not available in this LIVE browser. Enable browser speech backup or choose a voice installed in LIVE Studio/OBS.',started:false};
 const rate=Math.min(1.5,Math.max(.6,Number(controls.voiceRate)||1)),volume=Math.min(1,Math.max(0,Number.isFinite(controls.voiceVolume)?controls.voiceVolume:1));
 if(volume===0)return {ok:false,reason:'The saved overlay volume is 0%. Raise it in Settings → TTS.'};
 let reason=remoteReason||'speech-unavailable';for(let index=0;index<choices.length;index++){const choice=choices[index];let result=await speakOnce(synth,text,choice,rate,volume,browserPreference?.voiceLang||globalSettings?.voiceLang||'en-US');if(result.ok)return result;if(result.started)return {ok:false,reason:result.reason||'speech-interrupted',started:true,voiceName:result.voiceName};if(index===0&&result.retryable){await wait(180);result=await speakOnce(synth,text,choice,rate,volume,browserPreference?.voiceLang||globalSettings?.voiceLang||'en-US');if(result.ok)return result;if(result.started)return {ok:false,reason:result.reason||'speech-interrupted',started:true,voiceName:result.voiceName};}reason=result.reason||reason;}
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
   if(outputMode==='browser'&&!browserSpeechEnabled)await browserSpeechReady;
   const claimResponse=await fetch(api+'/v1/tts/overlay/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,eventId:snapshot.key,claimId,outputMode})});
   if(!claimResponse.ok)throw new Error('Could not claim this message for one-time playback.');const claim=await claimResponse.json();if(claim.claimed!==true)return;
   card.classList.remove('show');show(item.text);
   let result={ok:false,reason:'speech-unavailable'};
   try{
    await heartbeat('speaking',snapshot.key);
    const synth=window.speechSynthesis;
    // Queued messages normally inherit the latest saved account voice so
    // voice changes take effect without refreshing the browser source.
    // Keep a queued voice only when it is an explicit per-viewer override.
    const messageVoice=voiceForQueuedMessage(item,voice);
    result=await speakWithFallback(synth,item.text,messageVoice,voice,snapshot.key,claimId);
   }catch(error){result={ok:false,reason:error.message||'speech-unavailable'};}
   try{await fetch(api+'/v1/tts/overlay/ack',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,eventId:snapshot.key,claimId,played:result.ok,error:result.ok?'':result.reason,voiceName:result.voiceName})});}catch{}
   if(result.ok){card.classList.remove('show');await heartbeat('ready',snapshot.key,'played').catch(()=>{});}
   else{lastError=result.reason;show('Voice could not play. '+result.reason+' Check that this browser source is in the active LIVE Studio scene and its audio is enabled.');await heartbeat('error',snapshot.key,'failed',result.reason).catch(()=>{});await wait(6500);card.classList.remove('show');}
  }).catch(error=>{lastError=error?.message||'overlay-error';});
 });
}catch(error){show(error.message||'Nebula voice overlay unavailable.');}
