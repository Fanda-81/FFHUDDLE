import {Bone,Matrix4,Object3D,Quaternion,Vector3} from 'three';
interface Ribbon {side:'left'|'right';bones:Bone[];rest:Quaternion[];restPos:Vector3;points:Vector3[];previous:Vector3[];ready:boolean;attached:boolean}
const Y=new Vector3(0,1,0),SEGMENT=.08;
/** Three skinned bones per flag, world gravity and inertial Verlet points. Not cloth/self-collision. */
export class FlagSprings {
  enabled=true;waistLiftY=0;private ribbons:Ribbon[]=[];private work=new Vector3();private anchor=new Vector3();private direction=new Vector3();private baseAxis=new Vector3();private parentQ=new Quaternion();private baseQ=new Quaternion();private swing=new Quaternion();private targetQ=new Quaternion();
  private rotationMatrix=new Matrix4();
  private hips?:Bone;private legs:{upper:Bone;lower:Bone}[]=[];private capA=new Vector3();private capB=new Vector3();private nearest=new Vector3();private line=new Vector3();
  constructor(model:Object3D){const bones=new Map<string,Bone>();model.traverse(n=>{if(n instanceof Bone)bones.set(n.name,n);});
    for(const side of ['L','R'] as const){const names=[`WD_Flag_${side}`,`WD_Flag_${side}_Mid`,`WD_Flag_${side}_Tip`],chain=names.map(n=>bones.get(n));if(chain.every(b=>b instanceof Bone)){const actual=chain as Bone[];this.ribbons.push({side:side==='L'?'left':'right',bones:actual,rest:actual.map(b=>b.quaternion.clone()),restPos:actual[0].position.clone(),points:Array.from({length:4},()=>new Vector3()),previous:Array.from({length:4},()=>new Vector3()),ready:false,attached:true});}}
    for(const [name,bone] of bones){if(name.endsWith('Hips'))this.hips=bone;for(const side of ['Left','Right'])if(name.endsWith(side+'UpLeg')){const lower=[...bones.entries()].find(([n])=>n.endsWith(side+'Leg'))?.[1];if(lower)this.legs.push({upper:bone,lower});}}
  }
  get count():number{return this.ribbons.length;}
  setSideAttached(left:boolean,right:boolean):void{for(const r of this.ribbons){r.attached=r.side==='left'?left:right;r.bones[0].scale.setScalar(r.attached?1:0.0001);}}
  reset():void{for(const ribbon of this.ribbons)ribbon.ready=false;}
  prepare():void{for(const ribbon of this.ribbons){ribbon.bones[0].position.copy(ribbon.restPos);ribbon.bones[0].position.y+=this.waistLiftY;ribbon.bones[0].scale.setScalar(ribbon.attached?1:0.0001);for(let i=0;i<3;i++)ribbon.bones[i].quaternion.copy(ribbon.rest[i]);}}
  private avoid(point:Vector3,origin:Vector3):void{
    const capsule=(a:Vector3,b:Vector3,radius:number)=>{this.line.subVectors(b,a);const length=this.line.lengthSq(),t=length>1e-8?Math.max(0,Math.min(1,this.work.subVectors(point,a).dot(this.line)/length)):0;this.nearest.copy(a).addScaledVector(this.line,t);this.work.subVectors(point,this.nearest);if(this.work.lengthSq()<radius*radius){if(this.work.lengthSq()<1e-8)this.work.set(point.x>=a.x?1:-1,0,0);this.work.normalize();point.copy(this.nearest).addScaledVector(this.work,radius);point.sub(origin).normalize().multiplyScalar(SEGMENT).add(origin);}};
    for(const leg of this.legs){this.capA.setFromMatrixPosition(leg.upper.matrixWorld);this.capB.setFromMatrixPosition(leg.lower.matrixWorld);capsule(this.capA,this.capB,.10);}
    if(this.hips){this.capA.setFromMatrixPosition(this.hips.matrixWorld);this.capB.copy(this.capA);this.capA.y-=.04;this.capB.y+=.05;capsule(this.capA,this.capB,.13);}
  }
  step(dt:number):void{
    if(!this.enabled){this.reset();return;}
    const steps=Math.max(1,Math.ceil(Math.min(dt,.1)*60)),h=Math.min(dt,.1)/steps,damping=Math.pow(.94,h*60);
    for(const ribbon of this.ribbons){this.anchor.setFromMatrixPosition(ribbon.bones[0].matrixWorld);
      if(!ribbon.ready||ribbon.points[0].distanceTo(this.anchor)>1.5){for(let i=0;i<4;i++){ribbon.points[i].copy(this.anchor).addScaledVector(Y,-SEGMENT*i);ribbon.previous[i].copy(ribbon.points[i]);}ribbon.ready=true;}
      for(let step=0;step<steps;step++){
        ribbon.points[0].copy(this.anchor);
        for(let i=1;i<4;i++){const p=ribbon.points[i],prev=ribbon.previous[i];this.work.copy(p);p.addScaledVector(this.direction.subVectors(p,prev),damping);p.y-=9.8*h*h;prev.copy(this.work);}
        for(let iteration=0;iteration<3;iteration++)for(let i=0;i<3;i++){const a=ribbon.points[i],b=ribbon.points[i+1];this.direction.subVectors(b,a);if(this.direction.lengthSq()<1e-9)this.direction.set(0,-1,0);b.copy(a).addScaledVector(this.direction.normalize(),SEGMENT);this.avoid(b,a);}
      }
      for(let i=0;i<3;i++){const bone=ribbon.bones[i];this.parentQ.setFromRotationMatrix(this.rotationMatrix.extractRotation(bone.parent!.matrixWorld));this.baseQ.copy(this.parentQ).multiply(ribbon.rest[i]);this.baseAxis.copy(Y).applyQuaternion(this.baseQ).normalize();this.direction.subVectors(ribbon.points[i+1],ribbon.points[i]).normalize();this.swing.setFromUnitVectors(this.baseAxis,this.direction);this.targetQ.copy(this.swing).multiply(this.baseQ);bone.quaternion.copy(this.parentQ.invert().multiply(this.targetQ));bone.updateWorldMatrix(false,true);}
    }
  }
  /** Fixed scratch output is owned by the caller, useful for numerical acceptance and future replay. */
  writePoints(out:Float32Array):void{let i=0;for(const ribbon of this.ribbons)for(const p of ribbon.points){out[i++]=p.x;out[i++]=p.y;out[i++]=p.z;}}
}
