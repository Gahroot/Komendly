import { z } from 'zod';
import { sceneFor } from './foley-scenes';
import { phraseCues } from './phrase';
import { studies } from './sound-studies';
import { soundBank } from './sound-bank';

export const bank = new Map(soundBank.map(a => [a.id, a]));
const orbitDistance:Record<string,number>={Downbeat:1,Spread:.835,Sweep:.603,Touch:118/192,Orbit:.133,Tail:.057};
const part = (role:string, sound:string, phase:'travel'|'landing'|'release', offset:number, gain:number, why:string) => ({role,sound,phase,offset,gain,why});
export const designs = [
  { id:'chamber',title:'Close clicks, vast room',tags:'intimate mechanical foley scale footsteps tension metal close depth ambience industrial soundscape',lead:5940,duck:3,
    rule:'Use the first metal stop as the landing. Let the earlier steps stay small; ring into the next shot.',layers:[
      part('Chatter','typing-01','landing',0,-23,'Irregular, close mechanical taps.'),part('Stride','knock-02','landing',0,-26,'Four spaced contacts across the light.'),
      part('Slide','rumble-03','landing',0,-18,'Open the room as the machine moves.'),part('Lock','impact-03','landing',0,-8,'The heavy stop defines the scale.'),
      part('Return','impact-soft-05','landing',0,-9,'A smaller, higher metal rebound.'),part('Reveal','shimmer-02','landing',0,-15,'Leave a single glint over the ringing metal.')] },
  { id:'elastic',title:'Fold and unfold',tags:'logo animation motion design springy tactile warm elastic typography graphic title stillness playful',lead:1840,duck:2,
    rule:'Land on the last word. Keep the held title quiet; the exit unwinds the opening gesture.',layers:[
      part('Stamp','snap-02','landing',0,-17,'Seat the first mark.'),part('Turn','click-03','landing',0,-15,'A dry edge at the change of shape.'),
      part('Unfold','pop-02','landing',0,-14,'First word opens.'),part('Settle','pop-03','landing',0,-12,'Second word rests lower.'),
      part('Fold','paper-03','travel',0,-17,'One motion for the collapsing letters.'),part('Release','whoosh-soft-03','travel',0,-13,'Let the last motion thin out before speech.')] },
  { id:'orbit',title:'Launch, orbit, exhale',tags:'grokbot emotional release tempo cinematic music foley hush silence reveal heart campaign montage',lead:6400,duck:32,
    rule:'Pull the music out as the picture clears. Carry the last shimmer over the cut, leave the title still and let the last sound decay.',layers:[
      part('Downbeat','impact-01','travel',0,-12,'A low, wide opening for the launch.'),
      part('Spread','paper-03','travel',0,-13,'One real, textured pass for the whole fan of panels.'),
      part('Sweep','whoosh-short-04','travel',0,-13,'Follow the push into the reaction row.'),
      part('Touch','click-04','travel',0,-10,'Heart tally: small, rounded contacts on rising numbers. Move the group together or solo the run.'),
      part('Orbit','swell-03','travel',0,-11,'Gather air as the shape spins.'),
      part('Tail','shimmer-03','travel',0,-25,'Let a trace of air carry across the title cut.') ] },
  { id:'lock', title:'Slide and lock', tags:'icon logo UI card motion graphics click satisfying snap precise sharp reveal product launch weight', lead:420, duck:4,
    rule:'Let the sweep carry the motion. Keep the click and the quieter body together on the stop, even if the move gets shorter.', layers:[
      part('Travel','whoosh-short-03','travel',0,-17,'Crest as the card gathers speed.'), part('Contact','click-01','landing',0,-10,'Mark the first settled frame.'), part('Weight','impact-soft-02','landing',0,-16,'Give the click a physical base. Mute for a lighter object.')] },
  { id:'soften', title:'From weight to air', tags:'emotional foley soft tender warmth airy intimate relief quiet exhale floating texture transition', lead:1150, duck:10,
    rule:'Give the outgoing movement a low body and a close texture. Let both thin out as the picture opens up. No second impact on the title.', layers:[
      part('Body','impact-soft-03','travel',-170,-16,'One weight cue on the outgoing motion.'),part('Brush','paper-01','travel',0,-19,'Add a human edge to an otherwise digital move.'),part('Air','whoosh-soft-02','travel',175,-20,'Let the movement dissipate before the title settles.')] },
  { id:'surface', title:'Fingertip on glass', tags:'tactile intimate close foley hand contact glass warmth subtle friction quiet button touch human', lead:320, duck:3,
    rule:'Let a brush arrive just ahead of the fingertip, then join two very different attacks at contact. Keep the body lower than the detail.', layers:[
      part('Brush','paper-01','travel',0,-25,'Quiet friction suggests proximity.'),part('Contact','click-03','landing',0,-16,'A precise, small point of contact.'),part('Body','impact-soft-06','landing',8,-22,'A slight cushion makes it feel less mechanical.')] },
  { id:'reply', title:'Tap, flutter, reply', tags:'grokbot emotional foley organic tactile typing bubble gesture input response counter sequence payoff rhythm', lead:680, duck:6,
    rule:'Treat the movement as one phrase. Vary the little taps, leave a gap and answer with a softer, rounder sound. Leave the next hold empty.', layers:[
      part('First tap','click-03','travel',-115,-20,'Begin the gesture quietly.'),part('Flutter','click-02','travel',0,-17,'A small change of material keeps the repetition alive.'),part('Last tap','click-05','travel',90,-20,'Stop the run before the answer.'),part('Reply','pop-03','landing',0,-12,'Resolve on the changed state, not the first movement.')] },
  { id:'paper', title:'Page turn', tags:'paper physical swipe warm intimate texture book carousel transition organic tactile foley', lead:650, duck:2,
    rule:'Let texture lead the change. Keep the landing softer than the paper so it feels handled, not mechanical.', layers:[
      part('Turn','paper-01','travel',0,-13,'Friction before the cut.'),part('Settle','impact-soft-05','landing',0,-20,'Soft contact without a second accent.')] },
  { id:'space', title:'Quiet caption', tags:'silence intimate gentle voice talking head narration caption text dialogue soft restrained focus', lead:260, duck:6,
    rule:'Clear the music under the words. Only accent the important word, then leave the next line quiet.', layers:[
      part('Key word','pop-02','landing',0,-19,'A small punctuation mark below the voice.')] },
  { id:'lift', title:'Build and release', tags:'cinematic trailer anticipation tension suspense riser bass drop dramatic impact shimmer premium reveal release', lead:1600, duck:5,
    rule:'Align the crest, not the start, with the reveal. Leave room after the low hit for a bright tail.', layers:[
      part('Build','riser-01','landing',0,-16,'Arrive at the reveal.'),part('Body','sub-drop-04','landing',0,-13,'Give the cut depth.'),part('Release','shimmer-01','release',75,-21,'Carry brightness into the hold.')] },
  { id:'burst', title:'Digital interruption', tags:'tech glitch speed ramp short rewind whip cut glitch interruption punchy quick hook', lead:340, duck:3,
    rule:'Break the rhythm just before the cut and restore order with one dry snap.', layers:[
      part('Break','glitch-03','travel',0,-16,'Disturb the outgoing shot.'),part('Reset','snap-02','landing',0,-12,'Close the interruption cleanly.')] },
  { id:'close', title:'Close-up detail', tags:'macro camera zoom lens tactile product demo focus shutter camera detail freeze frame', lead:500, duck:2,
    rule:'Keep the approach airy and put the shutter on the frame that freezes, not the first moving frame.', layers:[
      part('Approach','whoosh-soft-03','travel',0,-20,'Follow the digital push.'),part('Freeze','shutter-02','landing',0,-12,'Mark the held frame.')] },
  { id:'breath', title:'Pause before the reveal', tags:'silence pause quiet gap negative space music duck anticipation relief breathe dramatic contrast', lead:520, duck:24,
    rule:'Pull the bed almost out before the change. Let it come back with the picture instead of adding a hit.', layers:[] },
];
export type Design = typeof designs[number];
export const soundSearchInput = z.object({query:z.string().max(240).default('')}).strict();
export function searchDesigns(query:string) {
  const words = [...new Set(query.toLowerCase().match(/[a-z0-9]+/g) ?? [])].filter(w=>w.length>1 && !['the','with','and','for','how','make','sound','effect','that','when','into','from'].includes(w));
  return designs.map(d=>{
    const text = `${d.title} ${d.tags} ${d.rule} ${d.layers.map(l=>l.sound+' '+l.why).join(' ')}`.toLowerCase();
    return { ...d, rank:words.reduce((n,w)=>n+Number(text.includes(w)),0) };
  }).filter(d=>!words.length || d.rank>0).sort((a,b)=>b.rank-a.rank);
}
export function soundSource(d:Design) {
  const study=studies.find(s=>s.design===d.id);
  return study?{source:study.source,production:study.production,timelineId:study.timelineId,startMs:study.startMs,endMs:study.endMs,basis:study.basis}:null;
}
const int=(min:number,max:number)=>z.number().int().min(min).max(max);
export const layerEdit = z.object({ role:z.string().min(1).max(30), sound:z.string().max(48).optional(), gain:int(-48,0).optional(), offset:int(-1500,1500).optional(), mute:z.boolean().optional() }).strict();
export const scoreInput=z.object({studyId:z.string().max(96).optional(),design:z.string().min(1).max(40),durationMs:int(500,30000),landMs:int(0,29999),music:z.boolean().optional(),leadMs:int(40,12000).optional(),speech:z.boolean().optional(),bedDuckDb:int(0,36).optional(),edits:z.array(layerEdit).max(6).optional()}).strict();
export type ScoreInput=z.input<typeof scoreInput>;
export function scoreSound(raw:ScoreInput) {
  const input=scoreInput.parse(raw);
  const d=designs.find(x=>x.id===input.design);
  if(!d || input.landMs>=input.durationMs) throw new Error('Choose a valid design and a landing within the clip.');
  const study=input.studyId?studies.find(s=>s.id===input.studyId && s.design===input.design):undefined;
  if(input.studyId&&!study)throw Error('Study does not match the chosen recipe.');
  const edits=input.edits??[];
  if(new Set(edits.map(e=>e.role)).size!==edits.length || edits.some(e=>!d.layers.some(l=>l.role===e.role))) throw new Error('Invalid or duplicate layer.');
  const lead=input.leadMs??(d.id==='orbit'?Math.max(40,Math.min(input.landMs,d.lead)):d.lead);
  const template=sceneFor(d.id);
  const scene=template?{id:d.id,scale:lead/d.lead,originMs:input.landMs-lead,anchorMs:template.land,points:template.points}:null;
  const warnings:string[]=[];
  const layers=d.layers.map(layer=>{
    const edit=edits.find(e=>e.role===layer.role);
    const asset=bank.get(edit?.sound??layer.sound);
    if(!asset) throw new Error('Unknown sound.');
    const crest=layer.phase==='travel'||['riser','swell'].includes(asset.family);
    const distance = d.id==='orbit' ? orbitDistance[layer.role]! : layer.phase==='travel'?.48:0;
    const relative=scene?Math.round(((scene.points as Record<string,number>)[layer.role]!-scene.anchorMs)*scene.scale):-Math.round(lead*distance);
    const anchorMs=input.landMs+relative+(edit?.offset??layer.offset);
    const speed=crest?Math.max(.65,Math.min(1.65,d.lead/lead)):1;
    const position=crest?asset.crestMs:asset.attackMs;
    // Incoming 30 fps title frame 2084. These are first readable increases, not guessed audio onsets.
    const tally=d.id==='orbit'&&layer.role==='Touch';
    const hits=tally?[10,19,29,39,49,59,61,64,67,70,73].map((frame,i)=>({
      count:43+i,sourceFrame:1956+frame,anchorMs:input.landMs-Math.round((128-frame)*lead/192)+(edit?.offset??0),
    })).filter((hit,i,list)=>hit.anchorMs>=0&&hit.anchorMs<Math.min(input.durationMs,input.landMs)&&
      (i===list.length-1||hit.anchorMs+48<=list[i+1]!.anchorMs)):[];
    const rawStart=tally?(hits[0]?.anchorMs??anchorMs):anchorMs-Math.round(position/speed);
    const startMs=Math.max(0,rawStart),endMs=tally?Math.min(input.durationMs,input.landMs,(hits.at(-1)?.anchorMs??rawStart)+100):Math.min(input.durationMs,rawStart+Math.ceil(asset.durationMs/speed));
    const skipped=tally?!hits.length:anchorMs<0||anchorMs>=input.durationMs||startMs>=endMs;
    if(!edit?.mute && (skipped||rawStart<0||endMs===input.durationMs)) warnings.push(`${layer.role}: ${skipped?'outside clip; skipped':'trimmed at clip edge'}`);
    return {role:layer.role,why:layer.why,phase:layer.phase,performance:scene&&!edit?.sound?scene.id:null,anchorMs:hits[0]?.anchorMs??anchorMs,hits,sync:tally?'visible_increments':crest?'crest':'attack',startMs:skipped?null:startMs,endMs:skipped?null:endMs,rawStart,speed,
      gainDb:(edit?.gain??layer.gain)-(input.speech?7:0),mute:Boolean(edit?.mute||skipped),asset, file:`/api/reference-library/sounds/${asset.id}`};
  });
  const duck=input.bedDuckDb??d.duck;
  const ducking=d.id==='orbit'?{startMs:Math.max(0,input.landMs-Math.round(lead*.105)),lowMs:Math.max(0,input.landMs-10),holdMs:input.durationMs,releaseMs:input.durationMs+1,db:duck}:{startMs:Math.max(0,input.landMs-Math.min(lead,500)),lowMs:Math.max(0,input.landMs-Math.min(100,Math.floor(lead/2))),holdMs:input.landMs+(d.id==='breath'?0:70),releaseMs:input.landMs+(d.id==='breath'?120:360),db:duck};
  const active=layers.filter(l=>!l.mute);
  const relationships=[
    ...active.flatMap(l=>l.hits.map(h=>({from:l.role,to:`heart count ${h.count}`,kind:'lands_on',offsetMs:0,anchorMs:h.anchorMs}))),
    ...active.map(l=>({from:l.role,to:'visual landing',kind:l.anchorMs===input.landMs?'lands_on':l.anchorMs<input.landMs?'leads':'answers',offsetMs:l.anchorMs-input.landMs,why:l.why})),
    ...active.flatMap((a,i)=>active.slice(i+1).map(b=>({from:a.role,to:b.role,kind:a.anchorMs===b.anchorMs?'stacked':a.anchorMs<b.anchorMs?'leads':'follows',offsetMs:a.anchorMs-b.anchorMs,overlapMs:Math.max(0,Math.min(a.endMs!,b.endMs!)-Math.max(a.startMs!,b.startMs!))}))),
    ...(duck?[{from:'music',to:'visual landing',kind:'yields',offsetMs:ducking.lowMs-input.landMs,depthDb:duck,returnMs:d.id==='orbit'?null:ducking.releaseMs}]:[]),
    ...(input.speech?active.map(l=>({from:l.role,to:'dialogue',kind:'yields',depthDb:7})):[]),
  ];
  const phrase = d.id==='orbit'?{leadMs:lead,cues:phraseCues(input.landMs,lead).flatMap(c=>{
    if(c.role!=='Heart tally')return [c];
    const hits=active.find(l=>l.role==='Touch')?.hits;
    return hits?.length?[{...c,startMs:hits[0]!.anchorMs,endMs:hits.at(-1)!.anchorMs}]:[];
  }),usage:'Optional new accompaniment, not source audio. Render with music for a full arrangement. Omit on a locked mix.'}:null;
  return {version:1 as const, input, scene, phrase, title:d.title, rule:d.rule, study, relationships,relationshipClock:'Target anchors in ms. Offset = from minus to; negative leads. Proposed mix, not source evidence.', evidence:study?{source:study.source,production:study.production,timelineId:study.timelineId,startMs:study.startMs,endMs:study.endMs,basis:study.basis}:soundSource(d), layers, ducking, warnings,
    mix:'48 kHz. Relative to each asset’s peak. Duck music only. Never duck a dialogue mix. Keep tails under the next line.',
    editor:`/dashboard/references/sound?score=${encodeURIComponent(JSON.stringify(input))}`};
}
export type SoundScore=ReturnType<typeof scoreSound>;
export function bedLevel(s:SoundScore,ms:number){
  const d=s.ducking;
  const depth=Math.max(0,Math.min(1,(ms-d.startMs)/Math.max(1,d.lowMs-d.startMs),(d.releaseMs-ms)/Math.max(1,d.releaseMs-d.holdMs)));
  return 10**(-depth*d.db/20);
}
