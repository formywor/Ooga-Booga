(()=>{'use strict';
const $=id=>document.getElementById(id),status=$('tts-status'),button=$('tts-create');
const api='https://api.scriptnovaa.com';
const keySlot='nebulaTtsApiKey.v1',overlaySlot='nebulaTtsOverlayUrl.v1';
const restoreButton=$('tts-restore');
function keepCredentials(key,url){try{sessionStorage.setItem(keySlot,key);sessionStorage.setItem(overlaySlot,url);}catch{}}
function setOverlayUrl(url){$('tts-overlay-url').value=url||'';const field=$('tts-browser-player-url'),link=$('tts-browser-player-open');try{const player=new URL(url,location.href);player.searchParams.set('output','browser');field.value=player.href;link.href=player.href;link.hidden=!url;}catch{field.value='';link.hidden=true;}}
function clearCredentials(){try{sessionStorage.removeItem(keySlot);sessionStorage.removeItem(overlaySlot);sessionStorage.removeItem('nebulaTtsWasConnected.v1');}catch{}}
function updateRestoreButton(){const account=window.NebulaAuth?.account;restoreButton.hidden=!(account?.emailVerified===true);}
async function restoreCredentials(){let key='',url='';try{key=sessionStorage.getItem(keySlot)||'';url=sessionStorage.getItem(overlaySlot)||'';}catch{}if(!/^nb_tts_[a-f0-9]{24}_[a-f0-9]{64}$/.test(key)||!url)return;let check=null;try{check=await fetch(api+'/v1/tts/usage',{headers:{Authorization:'Bearer '+key}});}catch{}if(check?.status===401){clearCredentials();return;}$('tts-key').value=key;setOverlayUrl(url);$('tts-credentials').hidden=false;button.hidden=true;status.textContent=check?.ok?'Your connection was restored after refreshing this tab. Both private values are ready to copy.':'Your saved connection was restored. Nebula could not verify it right now, but your saved values are still available.';}
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',async()=>{const input=$(b.dataset.copy);try{await navigator.clipboard.writeText(input.value);b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1200);}catch{input.select();document.execCommand('copy');b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1200);}}));
button?.addEventListener('click',async()=>{
 button.disabled=true;status.textContent='Creating a private connection…';
 try{
  let installationId=localStorage.getItem('nebulaTtsInstallId');if(!installationId){installationId=crypto.randomUUID()+crypto.randomUUID();localStorage.setItem('nebulaTtsInstallId',installationId);}
  const send=window.NebulaAuth?.authorizedFetch?.bind(window.NebulaAuth)||fetch;const response=await send(api+'/v1/tts/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({installationId})});
  const data=await response.json();if(!response.ok)throw new Error(data.code||'SETUP_FAILED');
  $('tts-key').value=data.apiKey;setOverlayUrl(data.overlayUrl);$('tts-credentials').hidden=false;button.hidden=true;clearCredentials();keepCredentials(data.apiKey,data.overlayUrl);
  status.textContent=data.accountSaved?'Connection created and linked to your Nebula account. It is also saved in this tab for refresh recovery.':'Connection created and saved in this tab for refresh recovery. Sign in with a verified Nebula account to save it across devices.';
 }catch(error){status.textContent=error.message==='SETUP_BURST_LIMIT'?'A lot of connections were created just now. Wait about a minute and try again.':'Could not create the connection. Please try again shortly.';button.disabled=false;}
});
restoreButton?.addEventListener('click',async()=>{const account=window.NebulaAuth?.account;if(account?.emailVerified!==true){status.textContent='Sign in with a verified Nebula account to restore its connection.';updateRestoreButton();return;}restoreButton.disabled=true;status.textContent='Restoring the connection saved to your account…';try{const response=await window.NebulaAuth.authorizedFetch(api+'/api/nebula/tts-safety/recover',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',credentials:'omit'}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.code||'RESTORE_FAILED');$('tts-key').value=data.apiKey;setOverlayUrl(data.overlayUrl);$('tts-credentials').hidden=false;button.hidden=true;clearCredentials();keepCredentials(data.apiKey,data.overlayUrl);status.textContent='Connection restored. The old TikFinity key was rotated; update TikFinity with this new key. Your overlay URL is unchanged.';}catch(error){status.textContent=error.message==='TTS_CONNECTION_NOT_FOUND'?'No saved connection was found. Create one while signed in to a verified account first.':'Could not restore the saved connection. Please try again.';}finally{restoreButton.disabled=false;}});
$('tts-test')?.addEventListener('click',async event=>{
 const testButton=event.currentTarget,apiKey=$('tts-key').value;
 if(!apiKey)return;
 testButton.disabled=true;status.textContent='Sending a harmless test message to your overlay…';
 try{
  const response=await fetch(api+'/v1/tts/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey,event:'chat',data:{username:'Nebula test',comment:'This is a harmless Nebula TTS connection test.'}})});
  const result=await response.json();if(!response.ok)throw new Error('HTTP '+response.status+' · '+(typeof result.code==='string'?result.code:'UNKNOWN_ERROR'));
  if(!result.queued){status.textContent='The test was filtered, so no audio was queued. Check your TTS moderation settings.';return;}
  status.textContent='Message passed moderation. Waiting for the overlay to confirm playback…';
  const deadline=Date.now()+12000;
  while(Date.now()<deadline){
   await new Promise(resolve=>setTimeout(resolve,900));
   const check=await fetch(api+'/v1/tts/overlay/status',{headers:{Authorization:'Bearer '+apiKey}});
   if(!check.ok)break;
   const overlay=await check.json();
   if(overlay.lastEventId===result.eventId&&overlay.lastResult==='played'){status.textContent='Test played by your Nebula overlay using '+(overlay.lastVoiceName||'the browser default voice')+'. If you could not hear it, check that the source is unmuted and routed to stream audio.';return;}
   if(overlay.lastEventId===result.eventId&&overlay.lastResult==='failed'){status.textContent='The overlay received the test but could not play it: '+(overlay.lastError||'check its selected voice and audio settings.');return;}
  }
  const check=await fetch(api+'/v1/tts/overlay/status',{headers:{Authorization:'Bearer '+apiKey}}).catch(()=>null),overlay=check?.ok?await check.json().catch(()=>null):null;
  status.textContent=overlay?.online?(overlay.outputMode==='browser'?'The test is waiting for the Nebula browser player. Open its player link and click Start browser speech.':'The test is waiting in the overlay queue. Keep the Nebula source active in the LIVE scene and confirm it is not muted.'):'The test passed moderation but the speech player is offline. Open the selected browser player or add the overlay to the active LIVE Studio scene.';
 }catch(error){status.textContent=error instanceof TypeError?'Could not reach Nebula’s API. Check your connection and retry.':'Test failed: '+error.message+'.';}
 finally{testButton.disabled=false;}
});
 $('tts-revoke')?.addEventListener('click',async()=>{const apiKey=$('tts-key').value;if(!apiKey||!confirm('Revoke this key and disconnect its voice overlay? This cannot be undone.'))return;try{const response=await fetch(api+'/v1/tts/revoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey})});if(!response.ok)throw new Error('REVOKE_FAILED');clearCredentials();$('tts-credentials').hidden=true;button.hidden=false;button.disabled=false;status.textContent='Connection revoked. Create a new one when you are ready.';}catch{status.textContent='Could not revoke the connection. Retry or use the revoke API from your saved key.';}});
void restoreCredentials().catch(()=>{});
window.addEventListener('nebula:account-change',updateRestoreButton);window.addEventListener('nebula:auth-state',updateRestoreButton);updateRestoreButton();
})();
