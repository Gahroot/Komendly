import { it, expect } from 'vitest';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { KIT_DIR } from '../src/studio/kit-install';
import { frameQa, qaRework, sampleFindings, type QaSample } from '../src/studio/frame-qa';
import { turnPrompt } from '../src/studio/brief';
import { leanTurnPrompt } from '../src/studio/lean-brief';

it('offers the rig for full and lean builds without forcing a redesign on edits',()=>{
  const brief={firstTurn:true,userText:'Animate a lever',attached:[]};
  for (const prompt of [turnPrompt,leanTurnPrompt]) {
    expect(prompt(brief)).toContain('kit/rig.md');
    expect(prompt({...brief,firstTurn:false})).not.toContain('kit/rig.md');
  }
});
it('reports the worst separation per support, tolerates subpixel noise and leaves ordinary scenes alone',()=>{
  const frame={width:1280,height:720};
  const samples:QaSample[]=[0,0.01,2,3,38,8].map((gap,t)=>({t,dense:true,els:[],texts:[],covers:[],media:[],decor:[],joints:[{part:'arm',support:'base',gap}]}));
  expect(sampleFindings(samples.slice(0,3),frame)).toEqual([]);
  const findings=sampleFindings(samples,frame);
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatchObject({level:'hard',kind:'joint-drift',times:[4]});
  expect(qaRework({findings,candidates:[]}).hard[0]).toContain('38px');
});
const available=await chromium.launch().then(async b=>{await b.close();return true}).catch(()=>false);
it.runIf(available)('keeps pivot and texture attached under camera movement, detects a competing transform in the actual player',async()=>{
  const root=await mkdtemp(join(tmpdir(),'studio-rig-'));
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({viewport:{width:600,height:360}});
    const req=createRequire(import.meta.url);
    await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({path:req.resolve('gsap/dist/gsap.min.js'),contentType:'application/javascript'}));
    for(const broken of [false,true]){
      const dir=join(root,broken?'bad':'good');await mkdir(dir);
      await copyFile(join(KIT_DIR,'rig.js'),join(dir,'rig.js'));
      const file=join(dir,'index.html');
      await writeFile(file,`<!doctype html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script><script src="./rig.js"></script><style>body{margin:0}#tip{transform-origin:50% 100%;transform-box:fill-box}</style></head><body>
      <div data-composition-id="main" data-start="0" data-width="600" data-height="360" data-duration="2"><svg width="600" height="360" viewBox="0 0 600 360"><g id="holder"><g id="tip"><rect id="surface" x="100" y="100" width="80" height="80"/><g id="ink"><rect x="90" y="80" width="130" height="130" fill="orange"/></g></g></g></svg></div>
      <script>const tl=gsap.timeline({paused:true});const joint=OzRig.joint('tip',140,180);OzRig.skin('ink','surface');
      OzRig.clock(tl,2,t=>{const u=OzRig.phase(t,0,2); document.getElementById('holder').setAttribute('transform','translate('+50*u+' 0) scale(1.3)');joint({degrees:30*u,sy:1-0.5*u});${broken?"document.getElementById('tip').style.transform='translate(0px, 40px)'":''}});
      window.__timelines={main:tl};</script></body></html>`);
      if(!broken){
        await page.goto('file://'+file);
        const states=await page.evaluate<Array<{gap:number;inside:boolean;outside:boolean;pose:string}>>(`(()=>[0,1.2,1.9,0.1,1.2,0].map(t=>{
          window.__timelines.main.seek(t,true);
          const tip=document.getElementById('tip'), p=new DOMPoint(140,180),a=p.matrixTransform(tip.getScreenCTM()),b=p.matrixTransform(tip.parentElement.getScreenCTM());
          const at=x=>{const pt=new DOMPoint(x,140).matrixTransform(tip.getScreenCTM());return document.elementFromPoint(pt.x,pt.y)?.parentElement?.id==='ink'};
          return {gap:Math.hypot(a.x-b.x,a.y-b.y),outside:at(95),inside:at(130),pose:tip.getAttribute('transform')};}))()`);
        expect(states[0]).toEqual(states[5]);expect(states[1]).toEqual(states[4]);expect(states[0]!.pose).not.toBe(states[1]!.pose);
        for(const state of states){expect(state.gap).toBeLessThan(.01);expect(state.inside).toBe(true);expect(state.outside).toBe(false)}
      }
      const qa=await frameQa(dir,{step:0.25});expect(qa?.samples).toBeGreaterThanOrEqual(8);
      expect(qa?.findings.filter(f=>f.kind==='joint-drift')).toHaveLength(broken?1:0);
    }
  } finally {await browser.close();await rm(root,{recursive:true,force:true})}
},60000);

it.runIf(available)('a rolling tool stays on a deforming surface through backward seeks and lifts only on release',async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    await page.setContent('<svg width="500" height="400"><g transform="translate(5 8) scale(1.4)"><rect id="surface" x="0" y="100" width="350" height="100"/><g id="tool"><rect width="40" height="24"/></g></g></svg>');
    await page.addScriptTag({path:join(KIT_DIR,'rig.js')});
    const gaps=await page.evaluate<number[]>(`(()=>{const place=OzRig.ride('tool',24);const sheet=document.getElementById('surface');
      return [0,1,.6,.2,1,2].map(t=>{const y=100+60*Math.min(1,t);sheet.setAttribute('y',y);place(40*t,y,t===2?10:0);
      return sheet.getBoundingClientRect().top-document.getElementById('tool').getBoundingClientRect().bottom;});})()`);
    expect(gaps.map(g=>Math.round(g*10)/10)).toEqual([0,0,0,0,0,14]);
  } finally {await browser.close()}
});

it('advises only on sustained overhang at one edge, preserving intentional entrances and hard QA priority',()=>{
  const frame={width:1280,height:720};
  const samples:QaSample[]=[0,.25,.5].map((t,i)=>({t,dense:true,els:[],texts:[],covers:[],media:[],decor:[],overhang:[{part:'#tip',side:'top',px:[29,38,11][i]!}]}));
  expect(sampleFindings(samples.slice(0,1),frame)).toEqual([]);
  expect(sampleFindings(samples,frame,{},[[0,.25]])).toEqual([]);
  const notes=qaRework({findings:sampleFindings(samples,frame),candidates:[]});
  expect(notes.hard).toEqual([]);expect(notes.advisory[0]).toMatch(/0.25.*#tip.*38px.*top/);
});
it.runIf(available)('flags a cropped arm with a sound pivot, not a reframed arm or deliberate closeup', async()=>{
  const root=await mkdtemp(join(tmpdir(),'studio-edge-'));
  try {
    await copyFile(join(KIT_DIR,'rig.js'),join(root,'rig.js'));
    await writeFile(join(root,'index.html'),`<!doctype html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script><script src="./rig.js"></script><style>body{margin:0}</style></head><body>
      <div data-composition-id="main" data-start="0" data-width="600" data-height="360" data-duration="1"><svg width="600" height="360">
      ${['cropped','normal','detail'].map((id,i)=>`<g id="support${i}" transform="translate(${i*190} ${i===1?100:0})" ${i===2?'data-oz-allow-crop':''}><g id="${id}"><rect x="10" y="20" width="135" height="24"/></g></g>`).join('')}
      </svg></div><script>const tl=gsap.timeline({paused:true});const joints=['cropped','normal','detail'].map(id=>OzRig.joint(id,10,32));OzRig.clock(tl,1,t=>joints.forEach(move=>move({degrees:-25-10*t})));window.__timelines={main:tl};</script></body></html>`);
    const qa=await frameQa(root,{step:.25});
    expect(qa?.findings.filter(f=>f.kind.startsWith('joint-'))).toEqual([expect.objectContaining({kind:'joint-edge',level:'advisory',target:'#cropped'})]);
  } finally {await rm(root,{recursive:true,force:true})}
},30000);
