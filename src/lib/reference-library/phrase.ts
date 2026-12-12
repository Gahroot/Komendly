// Original accompaniment. A phrase clock tied to the first clear frame, not a fixed cue sheet.
const hz=48000, tau=2*Math.PI;
export function phraseCues(land:number,lead:number){
  return [
    {role:'Pulse',startMs:land-lead,endMs:land-Math.round(.065*lead),why:'Bring bass and drums in under the campaign. Cut them before the clear frame.'},
    {role:'Heart tally',startMs:land-Math.round(118*lead/192),endMs:land-Math.round(55*lead/192),why:'Five measured steps, then a quick run of six. Let the rolling digits between them pass quietly.'},
    {role:'Title hold',startMs:land,endMs:land+2500,why:'Let the last turn decay over the title. No new notes while the words hold.'},
  ];
}
export function scorePhrase(out:Float32Array,land:number,lead:number,before:boolean,speech:boolean,level:(ms:number)=>number){
  const rel=land/1000,span=lead/1000,origin=rel-span;
  const beat=span/12, notes=[146.832,220,277.183,329.628,440,554.365,659.255,830.61];
  let seed=123456;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223|0)/2147483648);
  function add(start:number,len:number,fn:(t:number)=>number){
    const a=Math.round(start*hz), b=Math.min(out.length,a+Math.round(hz*len));
    for(let i=Math.max(0,a);i<b;i++)out[i]=out[i]!+fn((i-a)/hz)*Math.min(1,(b-i)/300);
  }
  function key(at:number,f:number,g:number,d:number,rounded=false){
    add(at,d*6,t=>{
      const p=tau*f*t+(rounded?-1.5:1.1)*Math.exp(-t*45);
      const body=Math.sin(p)+.32*Math.sin(2.003*p+.8*Math.exp(-t*28))+.16*Math.sin(3.01*p)*Math.exp(-t*14);
      return (1-Math.exp(-t*(rounded?520:110)))*Math.exp(-t/d)*body*g;
    });
  }
  // Identical harmony at identical gain in the music-only and arranged versions.
  for(let n=Math.floor(-origin/beat);origin+n*beat<out.length/hz;n++){
    if(!before && n>=12)break;
    const at=origin+n*beat,step=((n%8)+8)%8;
    if(step%4===0){
      const chord=step===0?[146.83,220,277.18,329.63]:[123.47,185,246.94,293.66];
      chord.forEach((f,j)=>key(at+j*.021,f,.062,.79));
    }
    const f=notes[[6,4,3,5,4,3,2,4][step]!]!;
    const tally=n>=5 && n<=10;
    if(before||!tally){key(at+beat*.49,f,.067,.166);key(at+beat*.86,f,.016,.2);}
  }
  if(!before){
    for(let n=0;n<12;n++){
      const at=origin+n*beat;
      if([0,1,3,4,6,8,10].includes(n)){
        const f=n<4?73.42:n<8?61.74:82.41;
        add(at,.37,t=>(.3*Math.sin(tau*(50*t+1.8*(1-Math.exp(-t*72))))+.055*noise()*Math.exp(-t*170))*Math.exp(-t*13));
        add(at+.04,beat*.82,t=>.17*Math.tanh(1.2*Math.sin(tau*f*t)+.44*Math.sin(2*tau*f*t))*Math.exp(-6*t)*Math.min(1,t*65));
      }
      if(n%2===1){
        let last=0;
        add(at,.22,t=>{const x=noise(),v=x-last;last=x;return (.12*v+.21*Math.sin(tau*194*t)*Math.exp(-40*t))*Math.exp(-t*23)});
      }
      for(const shift of (n>=5&&n<=10?[0]:[0,.52,.78])){
        let prev=0;
        add(at+beat*shift,.092,t=>{const x=noise(),v=x-prev;prev=x;return (shift===.52?.062:.026)*v*Math.exp(-t*53)});
      }
    }
    // Keep an unbroken, warm decay. No new note, echo attack or music restart on the title.
    for(let i=0;i<out.length;i++)out[i]=out[i]!*level(i/48);
    const swell=Math.min(.53,span*.095);
    add(rel-swell,swell+2.5,t=>{
      const env=t<swell?Math.sin(t/swell*Math.PI*.5)**2:Math.exp(-(t-swell)*2.15);
      return env*(.047*Math.sin(tau*220*t)+.023*Math.sin(tau*329.63*t)+.013*Math.sin(tau*440.43*t));
    });
  }
  for(let i=0;i<out.length;i++)out[i]=out[i]!*Math.min(1,i/600,(out.length-i)/9300)*(speech?.45:1);
}
