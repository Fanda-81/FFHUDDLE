import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {MATCH_RECORDINGS,resolveMatchCue,matchAmbience} from '../src/core/match_recordings';
import {MatchSimulation} from '../src/core/match';
import type {MotionManifest} from '../src/contracts';
test('all 36 original recordings and MP3 fallbacks exist, SHA256 is preserved',()=>{
 const source=JSON.parse(readFileSync(new URL('../public/assets/audio/match/source.json',import.meta.url),'utf8'));
 assert.equal(source.clips.length,36);
 for(const clip of source.clips){
 const bytes=readFileSync(new URL('../public/assets/audio/match/'+clip.file,import.meta.url));
 assert.equal(bytes.subarray(0,4).toString(),'OggS');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),clip.sha256);
 assert.ok(readFileSync(new URL('../public/assets/audio/match/'+clip.file.replace('.ogg','.mp3'),import.meta.url)).length>100);
 assert.ok(clip.duration>0);
 }
 const names=new Set(source.clips.map((c:{file:string})=>c.file.replace('.ogg','')));
 for(const list of Object.values(MATCH_RECORDINGS))for(const name of list)assert.ok(names.has(name));
});
test('QB cadence exclusively routes male, all original male variants retained',()=>{
 assert.deepEqual(resolveMatchCue('snap','male'),['snap_1','snap_2','greeting']);
 assert.deepEqual(resolveMatchCue('snap','female'),[]);assert.deepEqual(resolveMatchCue('snap'),[]);
 assert.equal(resolveMatchCue('catch','female').length,2);
});
test('ambience uses pregame, attack, defense and extra-point defense context',()=>{
 assert.equal(matchAmbience('ready','home',false,true),'pregame');
 assert.equal(matchAmbience('live','home',false,false),'ambience');
 assert.equal(matchAmbience('ready','away',false,false),'defense_ambience');
 assert.equal(matchAmbience('live','away',true,false),'try_defense');
 assert.equal(matchAmbience('over','home',false,false),undefined);
});
test('authoritative snap emits once with actual QB index for each team',()=>{
 const manifest:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8'));
 for(const team of ['home','away'] as const){
 const m=new MatchSimulation(new Map(manifest.clips.map(c=>[c.name,c])));m.restart(team);
 const cues:unknown[]=[];m.onRecordedCue=(cue,id)=>cues.push([cue,id]);
 assert.equal(m.snap(),true);assert.equal(m.snap(),false);
 assert.deepEqual(cues,[['snap',m.quarterback]]);
 }
});
