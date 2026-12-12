import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import type {MotionManifest} from '../src/contracts';
import {MatchSimulation,FIELD} from '../src/core/sim/match_simulation';
import {getDefensePlan,pickRedZoneDefense,redZoneMaxDepthYards} from '../src/core/playbook';
import {compileDefense,detour} from '../src/defense/CustomDefenseExecutor';
import {newDefense,normalizeDefense,mirrorDefense,DEF_SLOTS} from '../src/playbook/customDefenseTypes';
import {buildPlaybookExportPlan} from '../src/playbook/PlaybookImageExporter';
import {recognizeRouteStroke} from '../src/playbook/StrokeRecognizer';

const manifest:MotionManifest=JSON.parse(readFileSync('public/assets/motion.json','utf8'));
const specs=new Map(manifest.clips.map(c=>[c.name,c]));
class Match extends MatchSimulation {
  place(yards:number,side:'home'|'away'='away'){
    this.restart(side);
    this.los=this.direction()*(FIELD.goal-yards*FIELD.yard);
    this.lineup();
  }
  depth(slot:number){return (this.slots[slot+5].position.z-this.los)*this.direction()/FIELD.yard}
}

test('10 / 5 yard boundaries exclude loose shells, preserve press and double locks',()=>{
  for(const yards of [10,6,5,1]){
    const allowed=yards<=5?['D09','D11']:['D09','D10'];
    assert.deepEqual([0,.999].map(v=>pickRedZoneDefense(()=>v,[],yards).id),allowed);
    const m=new Match(specs,39);
    m.place(yards,'home');
    assert.ok(allowed.includes(m.activeDefensePlan.id));
    m.place(yards);
    m.setDefensePlan('D06');
    assert.equal(m.activeDefensePlan.id,allowed[1]);
    for(const i of [0,1,2])assert.ok(m.depth(i)<=(yards<=5?1.8:3)+1e-6);
    for(const i of [3,4])assert.ok(m.depth(i)>yards);
    m.setDefensePlan('D09');
    for(const i of [1,2,3,4])assert.ok(m.depth(i)>=1.5&&m.depth(i)<=2.2);
    assert.ok(m.depth(0)>=7);
  }
  assert.deepEqual(getDefensePlan('D09').blitzers,['LB']);
});

test('IFAF exact 7 yard snap, at most two blitzers, delayed rush and released controls',()=>{
  const p=newDefense();
  p.defenders[0].initialOffset.y=.7;
  p.defenders[0].delayedRushSec=.25;
  assert.equal(normalizeDefense(p).defenders[0].initialOffset.y,7);
  const m=new Match(specs,6);
  m.place(19);
  m.setCustomDefense(p);
  m.snap();
  const state=(slot:number)=>m.defensiveCoordinator.decisions.get(m.slots[5+slot].id);
  m.step({});
  assert.equal(state(0)?.state,'READ_RELEASE');
  assert.equal(state(1)?.primary,m.slots[2].id);
  assert.equal(state(4)?.state,'DEEP_PROTECTION');
  for(let i=0;i<9;i++)m.step({});
  assert.equal(state(0)?.state,'RUSH_QB');
  assert.ok(m.depth(0)<7);
  p.defenders[1].role='RUSHER';
  assert.equal(compileDefense(p).starts.CB1[1],7);
  p.defenders[2].role='RUSHER';
  assert.throws(()=>compileDefense(p),/最多指定 2/);
});

test('horizontal mirror reflects grid, ellipse, assignment and rush stroke in both export scopes',()=>{
  const p=newDefense();
  p.defenders[0].route=recognizeRouteStroke([{x:0,y:7},{x:3,y:4},{x:2,y:-1}])!;
  p.defenders[3].zoneArea={center:{x:-3,y:4},rx:3,ry:2};
  p.defenders[4].targetZoneId='Z9_D_L';
  const flip=mirrorDefense(p);
  assert.equal(flip.defenders[4].targetZoneId,'Z9_D_R');
  assert.equal(flip.defenders[3].zoneArea!.center.x,3);
  assert.equal(flip.defenders[1].manTargetSlot,'Z');
  assert.equal(flip.defenders[0].route!.sampledPoints.at(-1)!.x,-2);
  assert.equal(JSON.stringify(mirrorDefense(flip).defenders[0].route),JSON.stringify(p.defenders[0].route));
  for(const scope of ['custom','all'] as const){
    const entry=buildPlaybookExportPlan(scope,[],true,[p]).entries.at(-1)!;
    assert.ok(entry.kind==='defense'&&entry.plan.id===p.id&&entry.plan.starts.CB1[0]===9);
  }
});

test('asymmetric rush steers around blocker on chosen side, keeps free lane straight',()=>{
  const b={id:'C',slot:1,velocity:{x:0,z:0},position:{x:0,z:0},recovery:0};
  const start={x:0,z:2},qb={x:0,z:-4};
  assert.ok(detour(start,qb,[b],-1).x<-1);
  assert.ok(detour(start,qb,[b],1).x>1);
  assert.equal(detour(start,qb,[],1),qb);
});

test('drawn plays compress at 10, respect opt-out and always stay 0.8 m inside end line',()=>{
  const p=newDefense();
  p.defenders[4].initialOffset.y=21;
  for(const yards of [10,5,.1]){
    const m=new Match(specs,3);
    m.place(yards);
    m.setCustomDefense(p,true);
    assert.ok(m.depth(1)<=2.2+1e-6);
    assert.equal(m.slots[6].position.x,-9*FIELD.yard);
    const limit=redZoneMaxDepthYards(yards,(FIELD.halfLength-FIELD.goal)/FIELD.yard);
    assert.ok(m.activeDefensePlan.assignments.FS.zone!.b[1]<=limit+1e-6);
    m.setCustomDefense({...p,autoCompressInRedZone:false});
    assert.ok(Math.abs(m.depth(1)-3)<1e-6);
    m.snap();
    for(let n=0;n<10;n++){
      m.step({});
      for(const i of DEF_SLOTS.keys())assert.ok(m.depth(i)<=limit+1e-6);
    }
  }
});

test('manual input overrides a custom deep zone, release restores AI on the next tick',()=>{
  const m=new Match(specs,6);
  m.place(19);
  m.setCustomDefense(newDefense());
  m.select(m.defenseBase+4);
  m.snap();
  const fs=m.slots[9];
  for(let n=0;n<4;n++)m.step({9:{moveX:1,moveY:0,sprint:true,action:'none'}});
  assert.ok(fs.velocity.x>0);
  const v=fs.velocity.x;
  m.step({});
  assert.ok(fs.velocity.x<v && fs.velocity.z>0);
  assert.equal(m.defensiveCoordinator.decisions.get(fs.id)?.state,'DEEP_PROTECTION');
});

test('a drawn spy follows the patrol, a zone closes on a receiver entering its ellipse',()=>{
  const p=newDefense();
  p.defenders[3].route=recognizeRouteStroke([{x:3,y:5},{x:8,y:5},{x:8,y:7}])!;
  p.defenders[4].zoneArea={center:{x:-8,y:4},rx:3,ry:3};
  const m=new Match(specs,6);
  m.place(19);
  m.setCustomDefense(p);
  m.snap();
  m.slots[2].position={x:8*FIELD.yard,z:m.los+4*FIELD.yard};
  m.step({});
  assert.ok(m.defensiveCoordinator.decisions.get(m.slots[8].id)!.target.x<-6);
  assert.equal(m.defensiveCoordinator.decisions.get(m.slots[9].id)?.primary,m.slots[2].id);
});
