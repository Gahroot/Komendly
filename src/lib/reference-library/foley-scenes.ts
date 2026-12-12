/** New performances, not samples of either reference. All coordinates below are relative
 * to an editable layer, in seconds. Gain, timing, solo and mute are shared with the kit. */
const hz=48000,tau=2*Math.PI;
export const scenes={
  chamber:{land:5940,duration:8500,points:{Chatter:110,Stride:2700,Slide:5300,Lock:5940,Return:6240,Reveal:6980}},
  elastic:{land:1840,duration:7550,points:{Stamp:590,Turn:1180,Unfold:1660,Settle:1840,Fold:4680,Release:5630}},
};
export function sceneFor(id:string){return id==='chamber'||id==='elastic'?scenes[id]:null;}
export function sceneSound(out:Float32Array,design:string,role:string,anchor:number,gain:number,scale:number){
  let seed=53645;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223|0)/2147483648);
  function add(offset:number,seconds:number,fn:(t:number)=>number){
    const a=Math.round((anchor/1000+offset*scale)*hz), b=Math.min(out.length,a+Math.round(hz*seconds));
    for(let i=Math.max(0,a);i<b;i++)out[i]=out[i]!+gain*fn((i-a)/hz)*Math.min(1,(b-i)/290,i/110,(out.length-i)/3400);
  }
  function bell(at:number,f:number,amplitude:number,decay:number,attack=.001){
    add(at,decay*6,t=>amplitude*Math.sin(tau*f*t)*Math.min(1,t/attack)*Math.exp(-t/decay));
  }
  function air(at:number,seconds:number,amplitude:number,colour:number){
    let l=0;
    add(at,seconds,t=>{l+=colour*(noise()-l);return amplitude*l*Math.sin(t*Math.PI/seconds)**2;});
  }
  // Excite irregular metal modes through a short, dull strike. Diffuse the
  // return through damped delays so the shell rings in a room, not as a chord.
  function strike(at:number,weight:number,g:number,contactLength:number){
    const modes = Array.from({length:46},(_,i)=>{
      const freq=weight*(148+(i+noise()*.42)**1.55*11);
      const r=Math.exp(-1/(hz*(.09+.21*Math.abs(noise()))));
      const a=2*r*Math.cos(tau*freq/hz),b=r*r;
      const level=(.12+.038*noise())*Math.sin(tau*freq/hz)/(1+freq/1050);
      return {a,b,level,x:0,y:0};
    });
    const walls=[1229,1877,2683,3259,4391,5069].map(n=>({buf:new Float32Array(n),pos:0,lp:0}));
    let body=0;
    add(at,2.4,t=>{
      const n=noise();body+=.32*(n-body);
      const contact=(.32*n+.68*body)*Math.exp(-t/contactLength)*Math.min(1,t*840);
      let plate=0;
      for(const m of modes){
        const v=m.a*m.x-m.b*m.y+contact*m.level;
        m.y=m.x;m.x=v;plate+=v;
      }
      const close=.075*plate+.24*contact+body*1.06*Math.exp(-t*18);
      let room=0;
      for(const wall of walls){
        const v=wall.buf[wall.pos]!;
        wall.lp+=.4*(v-wall.lp);
        wall.buf[wall.pos]=close+.65*wall.lp;
        if(++wall.pos===wall.buf.length)wall.pos=0;
        room+=wall.lp;
      }
      return g*Math.tanh(close+.29*room);
    });
  }
  if(design==='chamber'){
    if(role==='Bed'){
      air(-.8,5.85,.21,.028);air(4.65,5.9,1.33,.029);
      // Air and a loose cable carry the ear from the last step to the next space.
      let l=0;
      add(0,8.5,t=>{l+=.105*(noise()-l);return .029*l*Math.min(1,t*55);});
      for(let n=0;n<17;n++){
        const t=3.02+Math.abs(noise())*.77;
        bell(t,2050+noise()*1230,.013,.042);
        air(t-.009,.041,.027,.39);
      }
      bell(.01,99,.019,2.6,.1);bell(.01,101,.012,2.8,.15);
      bell(4.95,49,.14,2.4,.48);bell(5.06,73.42,.088,1.6,.33);
      for(const f of [110,146.83,220,293.66,349.23]){
        bell(7.03,f,.22,1.3,.19);bell(7.055,f*1.006,.088,1.3,.24);
      }
    }
    if(role==='Chatter'){
      bell(.245,610,.21,.068,.032);bell(.34,523,.145,.084,.044);
      [0,.179,.29,.532,.82,.98,1.04,1.23,1.35,1.54,1.63,1.75,1.85,2.07].forEach((x,i)=>{
        const f=[580,740,492,664][i%4]!;
        bell(x,f,.33,.012);bell(x,f*2.64,.28,.011);bell(x+.023,f*.52,.24,.018);
        add(x,.065,t=>noise()*.97*Math.exp(-119*t));
        add(x+.036,.048,t=>noise()*(i%3===1?.6:.22)*Math.exp(-99*t));
      });
    }else if(role==='Stride'){
      [0,.61,1.275,1.936].forEach((x,i)=>{
        const force=[.63,.88,1,1.11][i]!;
        bell(x,96-i*5,.67*force,.049);bell(x+.023,166-i*6,.33*force,.023);
        add(x+.012,.1,t=>.21*force*noise()*Math.exp(-t*57));
        air(x+.04,.14,.18*force,.19);
        add(x,.17,t=>.57*force*Math.sin(tau*(56*t+.8*(1-Math.exp(-84*t))))*Math.exp(-25*t));
        air(x-.048,.068,i%2===0?.145:.07,.17);air(x+.008,.094,.2,.09);
        bell(x+.012,266-i*11,.23*force,.022);bell(x+.006,378+i*21,.18*force,.019);
        add(x+.004,.068,t=>.42*force*noise()*Math.exp(-t*164));
      });
    }else if(role==='Slide'){
      air(-.29,.86,.51,.056);
      add(-.23,.83,t=>Math.sin(Math.PI*t/.83)**2*(.083*Math.sin(tau*(165*t-63*t*t))+.04*Math.sin(tau*(350*t-91*t*t))));
      for(let i=0;i<9;i++)air(i*.061,.104,.32+i*.059,.14);
    }else if(role==='Lock'){
      strike(0,1,.96,.012);
      // Scrape into the stop rather than striking a third time.
      strike(-.378,.62,.26,.06);
      air(-.52,.55,.79,.065);
      bell(.007,91,.32,.097,.009);
      bell(-.265,112,.21,.15);bell(-.24,221,.13,.14);
      for(let n=0;n<4;n++)add(-.32+n*.034,.09,t=>noise()*.18*Math.exp(-t*50));
    }
    else if(role==='Return')strike(0,1.38,.84,.007);
    else if(role==='Reveal'){
      // One bright edge, then a continuous breath as the small horn extends.
      air(.03,1.21,.32,.091);
      add(.21,1.32,t=>Math.sin(Math.PI*t/1.32)**2*.14*Math.sin(tau*(440*t+.32*Math.sin(11*t))));
      for(const [n,f] of [880,1320,2078,2924].entries())bell(n*.023,f,.16/(1+n*.5),.42);
      air(0,.42,.38,.5);
      add(-.22,.86,t=>.2*Math.sin(Math.PI*t/.86)**2*Math.sin(tau*(280*t+48*t*t)+4*Math.sin(64*t)));
    }
  }else if(design==='elastic'){
    if(role==='Bed'){
      add(0,7.6,t=>{
        const pitch=t<3.25?1:.68;
        const p=tau*146.83*(Math.min(t,3.25)+pitch*Math.max(t-3.25,0))+.48*Math.sin(7*t);
        return .21*Math.sin(p)*Math.min(1,t*4)*(.62+.31*Math.cos(2.7*t))+.105*Math.sin(2*p)*Math.sin(t*1.58)**2;
      });
      bell(2.18,73.42,.34,.55,.27);bell(3.36,98,.47,.49,.21);
      air(1.62,2.45,.14,.057);air(3.14,1.34,.16,.04);
      // Modulate one sustained voice through the hold rather than re-triggering it.
      add(.05,5.2,t=>{
        const p=tau*220*t+.71*Math.sin(5*t)+.39*Math.sin(t*8.4);
        const opening=.5-.5*Math.cos(2.24*t);
        return (.14*Math.sin(p)+.065*Math.sin(2*p)*opening)*Math.sin(Math.PI*t/5.2);
      });
      // Let the soft substrate move while the headline holds; no extra note attacks.
      add(1.8,3.06,t=>Math.sin(Math.PI*t/3.06)**2*(.34*Math.sin(tau*220*t+.75*Math.sin(4.6*t))+.16*Math.sin(tau*329.63*t)));
      // Open the filter into the returning hands without another click.
      add(6.32,1.49,t=>.25*Math.sin(Math.PI*t/1.49)**2*Math.sin(tau*(185*t-6*Math.sin(2.2*t))));
      for(const [at,f,d] of [[0,293.66,2],[1.17,246.94,1.35],[2.32,220,2],[3.4,146.83,2.23],[4.65,220,1.5],[5.74,293.66,1.3],[6.39,369.99,1.6],[6.58,440,1.6]] as const){
        bell(at,f,.34,d*.61,.21);bell(at,f*1.002,.23,d*.53,.17);bell(at,f*.5,.24,d*.47,.24);
      }
    }else if(role==='Stamp'){
      add(0,.39,t=>.8*Math.sin(tau*(110*t+2.4*(1-Math.exp(-75*t))))*Math.exp(-22*t));
      bell(.035,587,.16,.08);
      add(0,.042,t=>noise()*.8*Math.exp(-106*t));
    }else if(role==='Turn'){
      air(-.095,.135,.41,.24);bell(0,874,.41,.026);bell(.019,440,.23,.042);
    }else if(role==='Unfold'||role==='Settle'){
      const f=role==='Unfold'?392:294;
      add(0,.38,t=>.68*Math.sin(tau*(f*t-.84*(1-Math.exp(-117*t))))*Math.exp(-12*t));
      bell(.002,f*2.01,.19,.11);air(-.09,.115,.28,.19);
    }else if(role==='Fold'){
      add(0,.31,t=>.32*Math.sin(tau*(392*t-290*t*t))*Math.exp(-10*t));
      air(-.12,.32,.48,.19);
    }else if(role==='Release'){
      air(-.29,.39,.68,.16);
      for(let n=0;n<8;n++){
        const off=-.228+n*.047;
        bell(off,224+noise()*68,.42,.023);
        add(off,.029,t=>.16*noise()*Math.exp(-88*t));
      }
      add(-.26,.46,t=>.29*Math.sin(tau*(525*t-502*t*t)+1.1*Math.sin(t*131))*Math.sin(Math.PI*t/.46)**2);
      bell(.05,110,.34,.18);
    }
  }
}
