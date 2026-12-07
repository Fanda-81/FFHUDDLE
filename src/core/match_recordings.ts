/** Original Godot cue catalog, pure routing only.
 * resolveMatchCue('snap','female') -> []; female QB slot deliberately awaits recordings.
 * Other recordings are shared field/announcer audio, never pitch-shifted to impersonate gender.
 */
export const MATCH_RECORDINGS={
 catch:['catch_1','catch_2'],whistle:['whistle_1','whistle_2','whistle_3'],
 penalty:['penalty_1','penalty_2'],lob:['lob_1','lob_2'],velcro:['flag'],advance:['advance'],
 incomplete:['incomplete_1','incomplete_2'],score:['score'],touchdown:['touchdown_1','touchdown_2','score'],
 deep_catch:['deep_catch'],snap:['snap_1','snap_2','greeting'],huddle:['huddle_1','huddle_2'],
 ambience:['ambience_1','ambience_2','ambience_3','ambience_4','ambience_5','ambience_6','ambience_7'],
 ready:['ready'],try_defense:['try_defense'],defense_ambience:['defense_ambience'],
 defense_stop:['defense_stop'],defense_chant:['defense_chant_1','defense_chant_2'],pregame:['pregame'],
} as const;
export type MatchCue=keyof typeof MATCH_RECORDINGS;
export type AmbienceContext='pregame'|'ambience'|'defense_ambience'|'try_defense';
export function resolveMatchCue(cue:MatchCue,gender?:'male'|'female'):readonly string[]{
 return cue==='snap'&&gender!=='male'?[]:MATCH_RECORDINGS[cue];
}
export function matchAmbience(phase:string,possession:string,extra:boolean,opening:boolean):AmbienceContext|undefined{
 if(phase==='over')return undefined;
 return opening?'pregame':possession==='away'?(extra?'try_defense':'defense_ambience'):'ambience';
}
