export function createSpeechFallbackPlan(voices,preference,allowBackup=true){
 const selected=voices.find(voice=>preference?.voiceURI&&voice.voiceURI===preference.voiceURI)||(preference?.voiceName&&voices.find(voice=>voice.name.toLowerCase()===preference.voiceName.toLowerCase()&&(!preference.voiceLang||voice.lang.toLowerCase()===preference.voiceLang.toLowerCase())));
 const plan=selected?[selected]:[];
 if(!allowBackup)return plan;
 const language=(preference?.voiceLang||'en-US').toLowerCase();
 plan.push(...voices.filter(voice=>voice!==selected&&voice.lang.toLowerCase()===language).sort((a,b)=>Number(b.localService)-Number(a.localService)));
 // null asks the browser to use its own default and is intentionally last.
 plan.push(null);
 return plan;
}
