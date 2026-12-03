export function voiceForQueuedMessage(item,latestVoice){
 if(item?.voiceOverride===true&&item.voice)return item.voice;
 if(latestVoice&&Object.keys(latestVoice).length)return latestVoice;
 return item?.voice||latestVoice||{};
}

export function createSpeechFallbackPlan(voices,preference,allowBackup=true){
 const selected=voices.find(voice=>preference?.voiceURI&&voice.voiceURI===preference.voiceURI)||(preference?.voiceName&&voices.find(voice=>voice.name.toLowerCase()===preference.voiceName.toLowerCase()&&(!preference.voiceLang||voice.lang.toLowerCase()===preference.voiceLang.toLowerCase())));
 const plan=selected?[selected]:[];
 if(!allowBackup)return plan;
 const language=(preference?.voiceLang||'en-US').toLowerCase();
 const candidates=voices.filter(voice=>voice!==selected&&!voice.default).sort((a,b)=>Number(b.localService)-Number(a.localService));
 const family=language.split('-')[0],sameLanguage=candidates.filter(voice=>voice.lang.toLowerCase()===language),sameFamily=candidates.filter(voice=>voice.lang.toLowerCase()!==language&&voice.lang.toLowerCase().split('-')[0]===family),english=candidates.filter(voice=>!sameLanguage.includes(voice)&&!sameFamily.includes(voice)&&voice.lang.toLowerCase().startsWith('en-')),other=candidates.filter(voice=>!sameLanguage.includes(voice)&&!sameFamily.includes(voice)&&!english.includes(voice));
 plan.push(...sameLanguage,...sameFamily,...english,...other);
 // Prefer the browser's explicitly identified default last so the overlay can
 // report its actual name. Use implicit browser default only when none is listed.
 const browserDefault=voices.find(voice=>voice.default&&voice!==selected);
 if(browserDefault)plan.push(browserDefault);else plan.push(null);
 return plan;
}
