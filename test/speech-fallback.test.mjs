import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSpeechFallbackPlan} from '../tts-safety/overlay/speech-fallback.mjs';

test('selected local voice is tried first and browser default is last',()=>{
 const selected={voiceURI:'uk-male',name:'Google UK English Male',lang:'en-GB',localService:true};
 const alternate={voiceURI:'uk-female',name:'Google UK English Female',lang:'en-GB',localService:true};
 const browserDefault={voiceURI:'default',name:'Browser default voice',lang:'en-US',localService:true,default:true};
 const other={voiceURI:'us',name:'Google US English',lang:'en-US',localService:true};
 const plan=createSpeechFallbackPlan([alternate,browserDefault,other,selected],{voiceURI:'uk-male',voiceName:selected.name,voiceLang:'en-GB'},true);
 assert.deepEqual(plan,[selected,alternate,other,browserDefault]);
});

test('browser-local fallback is opt-in and does not silently select another voice when disabled',()=>{
 const available={voiceURI:'uk',name:'Google UK English Male',lang:'en-GB',localService:true};
 const browserDefault={voiceURI:'default',name:'Browser default voice',lang:'en-US',localService:true,default:true};
 assert.deepEqual(createSpeechFallbackPlan([available],{voiceURI:'missing',voiceName:'Unavailable voice',voiceLang:'en-GB'},false),[]);
 assert.deepEqual(createSpeechFallbackPlan([available,browserDefault],{voiceURI:'missing',voiceName:'Unavailable voice',voiceLang:'en-GB'},true),[available,browserDefault]);
});

test('saved voice matches by name and language when browser voice identifiers differ',()=>{
 const selected={voiceURI:'studio-uk',name:'Google UK English Male',lang:'en-GB',localService:true};
 const plan=createSpeechFallbackPlan([selected],{voiceURI:'chrome-uk',voiceName:'Google UK English Male',voiceLang:'en-GB'},true);
 assert.equal(plan[0],selected);
 assert.equal(plan.at(-1),null);
});

test('an explicit matching-family browser voice is preferred over the default fallback',()=>{
 const browserDefault={voiceURI:'default',name:'Browser default voice',lang:'en-US',localService:true,default:true};
 const english={voiceURI:'english',name:'Google US English',lang:'en-US',localService:true};
 const other={voiceURI:'french',name:'French voice',lang:'fr-FR',localService:true};
 const plan=createSpeechFallbackPlan([browserDefault,other,english],{voiceName:'Missing UK voice',voiceLang:'en-GB'},true);
 assert.deepEqual(plan,[english,other,browserDefault]);
});
