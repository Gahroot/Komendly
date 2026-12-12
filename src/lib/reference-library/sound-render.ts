import { sceneSound } from './foley-scenes';
import { scorePhrase } from './phrase';
import { bedLevel, type SoundScore } from './sound-score';

const hz=48000;
export function pcm(bytes:Uint8Array){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(v.getUint32(0)!==0x52494646||v.getUint32(8)!==0x57415645) throw Error('Expected WAV');
  let valid=false;
  for(let i=12;i+8<=v.byteLength;){
    const size=v.getUint32(i+4,true);
    if(i+8+size>v.byteLength) break;
    if(v.getUint32(i)===0x666d7420) valid=v.getUint16(i+8,true)===1 && v.getUint16(i+10,true)===1 && v.getUint32(i+12,true)===hz && v.getUint16(i+22,true)===16;
    if(valid&&v.getUint32(i)===0x64617461){
      const values=new Float32Array(size/2);
      for(let n=0;n<values.length;n++) values[n]=v.getInt16(i+8+n*2,true)/32768;
      return values;
    }
    i+=size+8+(size%2);
  }
  throw Error('Expected 48 kHz mono PCM16');
}
export function wav(samples:Float32Array){
  const bytes=new Uint8Array(44+samples.length*2), v=new DataView(bytes.buffer);
  v.setUint32(0,0x52494646);v.setUint32(4,bytes.length-8,true);v.setUint32(8,0x57415645);
  v.setUint32(12,0x666d7420);v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,hz,true);v.setUint32(28,hz*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  v.setUint32(36,0x64617461);v.setUint32(40,bytes.length-44,true);
  for(let i=0;i<samples.length;i++) v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]!))*32767),true);
  return bytes;
}
export type ReadSound=(id:string)=>Promise<Uint8Array>;
export async function renderSound(score:SoundScore,read:ReadSound, options:{bed?:boolean;before?:boolean;solo?:string}={}){
  const out=new Float32Array(score.input.durationMs*48);
  if(score.phrase && options.bed && !options.solo)scorePhrase(out,score.input.landMs,score.phrase.leadMs,!!options.before,!!score.input.speech,t=>bedLevel(score,t));
  if(score.scene&&options.bed&&!options.solo){
    sceneSound(out,score.scene.id,'Bed',score.scene.originMs,score.input.speech?.09:.22,score.scene.scale);
    if(!options.before)for(let i=0;i<out.length;i++)out[i]=out[i]!*bedLevel(score,i/48);
  }
  const active=score.layers.filter(l=>!options.before && !l.mute && (!options.solo || options.solo===l.role));
  const files=await Promise.all(active.map(l=>read(l.asset.id).then(pcm)));
  for(const [index,l] of active.entries()){
    const samples=files[index]!;
    let peak=.00001;
    for(const x of samples) peak=Math.max(peak,Math.abs(x));
    const volume=10**(l.gainDb/20);
    if(l.performance&&score.scene)sceneSound(out,l.performance,l.role,l.anchorMs,volume,score.scene.scale);
    const gain=volume/peak*(l.performance?(l.role==='Stride'?.29:l.role==='Chatter'?.38:.58):1);
    if(l.hits.length){
      // A short dry contact and an elastic bubble share one onset. No delayed pitched reply.
      for(const [index,h] of l.hits.entries()){
        const start=h.anchorMs*48, end=Math.min(out.length,l.endMs!*48,start+4800);
        const rapid=h.count>=48;
        const f=285+(h.count-44)*13+(index%2?9:-5);
        const depth=h.count===43?.7:h.count===53?1.06:rapid?.81:index%2?.86:.94;
        for(let i=start;i<end;i++){
          const t=(i-start)/hz, p=2*Math.PI*(f*t-1.45*(1-Math.exp(-72*t)));
          const tick=(samples[l.asset.attackMs*48+i-start]??0)/peak;
          const body=(Math.sin(p)+.26*Math.sin(2*p+.45))*Math.min(1,t*850)*Math.exp(-t*(rapid?69:52));
          const edge=Math.min(1,(end-i)/160);
          out[i]=out[i]!+gain*depth*edge*(body+.54*tick*Math.exp(-85*t));
        }
      }
      continue;
    }
    const start=l.rawStart*48, end=Math.min(out.length,Math.ceil(start+samples.length/l.speed));
    for(let i=Math.max(0,start);i<end;i++){
      const p=(i-start)*l.speed, j=Math.floor(p), fraction=p-j;
      const value=(samples[j]??0)*(1-fraction)+(samples[j+1]??0)*fraction;
      const edge=Math.min(1,(end-i)/240,start<0?i/144:1);
      out[i]=out[i]!+value*gain*edge;
    }
  }
  // An original, quiet audition bed. It never replaces an existing soundtrack or goes into the isolated FX stem.
  if(options.bed&&!options.solo&&!score.phrase&&!score.scene){
    const notes=[110,164.81,220,277.18];
    for(let i=0;i<out.length;i++){
      const t=i/hz, note=notes[Math.floor(t*4)%4]!;
      const level=options.before?1:bedLevel(score,t*1000);
      const envelope=Math.sin(Math.PI*(t*4%1))**2;
      out[i]=out[i]!+level*Math.min(1,i/1000,(out.length-i)/4800)*(.046*Math.sin(2*Math.PI*110*t)+.065*envelope*Math.sin(2*Math.PI*note*t));
    }
  }
  let peak=0;
  for(const x of out) peak=Math.max(peak,Math.abs(x));
  if(peak>.89) for(let i=0;i<out.length;i++) out[i]=out[i]!*.89/peak;
  return wav(out);
}
