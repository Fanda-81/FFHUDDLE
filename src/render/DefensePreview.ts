import {CanvasTexture,Mesh,MeshBasicMaterial,PlaneGeometry,SRGBColorSpace,type Scene} from 'three';
import {FIELD,type MatchSimulation} from '../core/sim/match_simulation';
import {paintDefense,TARGETS} from '../playbook/defenseDiagram';
import {PLAY_FIELD_BOUNDS as bounds} from '../playbook/customPlayTypes';
import type {DefensePlan} from '../core/playbook';

/** A single transparent grass decal, allocated only on first use, redrawn once per lineup. */
export class DefensePreview {
  private plane?:Mesh<PlaneGeometry,MeshBasicMaterial>;
  private plan?:DefensePlan;
  private serial=-1;
  update(scene:Scene,m:MatchSimulation,enabled:boolean){
    const plan=m.activeDefensePlan;
    const fade=m.phase==='ready'?1:m.phase==='live'?Math.max(0,1-m.snapElapsed/.45):0;
    if(!enabled||!plan.custom||!fade){
      if(this.plane)this.plane.visible=false;
      return;
    }
    const scale=FIELD.yard;
    if(!this.plane){
      const canvas=document.createElement('canvas');
      canvas.width=768;canvas.height=768;
      const map=new CanvasTexture(canvas);map.colorSpace=SRGBColorSpace;
      const geometry=new PlaneGeometry((bounds.maxX-bounds.minX)*scale,(bounds.maxY-bounds.minY)*FIELD.yard);
      geometry.rotateX(-Math.PI/2);
      this.plane=new Mesh(geometry,new MeshBasicMaterial({map,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
      this.plane.name='Defense assignments';scene.add(this.plane);
    }
    const plane=this.plane;
    if(plan!==this.plan||m.playSerial!==this.serial){
      const d=m.direction();
      const project=(slot:number)=>{
        const p=m.players[m.offenseBase+slot].position;
        return {x:-d*p.x/scale,y:d*(p.z-m.los)/FIELD.yard};
      };
      const targets:typeof TARGETS={C:project(1),X:project(2),Y:project(3),Z:project(4)};
      const map=plane.material.map!;
      const canvas=map.image as HTMLCanvasElement,ctx=canvas.getContext('2d')!;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      paintDefense(ctx,plan.custom,canvas.width,canvas.height,{turf:plan,targets,qb:project(m.quarterback-m.offenseBase)});
      map.needsUpdate=true;
      plane.rotation.y=d>0?Math.PI:0;
      plane.position.set(0,.046,m.los+d*FIELD.yard*(bounds.minY+bounds.maxY)/2);
      this.plan=plan;this.serial=m.playSerial;
    }
    plane.material.opacity=.38*fade;
    plane.visible=true;
  }
  dispose(){
    this.plane?.removeFromParent();
    this.plane?.geometry.dispose();
    this.plane?.material.map?.dispose();
    this.plane?.material.dispose();
    this.plane=undefined;this.plan=undefined;
  }
}
