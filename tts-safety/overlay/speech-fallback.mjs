export function createSpeechFallbackPlan(voices,preference,allowBackup=true){
 const selected=voices.find(voice=>preference?.voiceURI&&voice.voiceURI===preference.voiceURI)||(preference?.voiceName&&voices.find(voice=>voice.name.toLowerCase()===preference.voiceName.toLowerCase()&&(!preference.voiceLang||voice.lang.toLowerCase()===preference.voiceLang.toLowerCase())));
 const plan=selected?[selected]:[];
 if(!allowBackup)return plan;
 const language=(preference?.voiceLang||'en-US').toLowerCase();
 plan.push(...voices.filter(voice=>voice!==selected&&!voice.default&&voice.lang.toLowerCase()===language).sort((a,b)=>Number(b.localService)-Number(a.localService)));
 // Prefer the browser's explicitly identified default last so the overlay can
 // report its actual name. Use implicit browser default only when none is listed.
 const browserDefault=voices.find(voice=>voice.default&&voice!==selected);
 if(browserDefault)plan.push(browserDefault);else plan.push(null);
 return plan;
}
