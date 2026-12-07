import {Bone,Matrix4,Object3D,Quaternion,Vector3} from 'three';
export interface ClothBoneSpec {name:string;driver:string;maxOffsetM:number}
interface Hem {bone:Bone;driver:Bone;rest:Vector3;offset:Vector3;velocity:Vector3;lastDriver:Vector3;lastVelocity:Vector3;ready:boolean;limit:number}
/** Millimeter-scale bone offsets, reusing the reviewed <=20% cloth weights. */
export class ClothSprings {
  enabled=true;private states:Hem[]=[];private current=new Vector3();private velocity=new Vector3();private acceleration=new Vector3();private target=new Vector3();private local=new Vector3();private inverse=new Quaternion();private rotationMatrix=new Matrix4();
  constructor(model:Object3D,specs:readonly ClothBoneSpec[]){const bones=new Map<string,Bone>();model.traverse(n=>{if(n instanceof Bone)bones.set(n.name,n);});for(const spec of specs){const bone=bones.get(spec.name),driver=bones.get(spec.driver.replace(':','_'));if(bone&&driver)this.states.push({bone,driver,rest:bone.position.clone(),offset:new Vector3(),velocity:new Vector3(),lastDriver:new Vector3(),lastVelocity:new Vector3(),ready:false,limit:Math.max(0,Math.min(.004,spec.maxOffsetM))});}}
  reset():void{for(const s of this.states){s.offset.set(0,0,0);s.velocity.set(0,0,0);s.ready=false;}}
  prepare():void{for(const s of this.states)s.bone.position.copy(s.rest);}
  step(dt:number):void{
    if(!this.enabled||dt<=0){if(!this.enabled)this.reset();return;}
    const count=Math.max(1,Math.ceil(Math.min(dt,.1)*60)),h=Math.min(dt,.1)/count;
    for(const s of this.states){this.current.setFromMatrixPosition(s.driver.matrixWorld);if(!s.ready||this.current.distanceTo(s.lastDriver)>1.5){s.lastDriver.copy(this.current);s.lastVelocity.set(0,0,0);s.offset.set(0,0,0);s.velocity.set(0,0,0);s.ready=true;}
      this.velocity.subVectors(this.current,s.lastDriver).divideScalar(Math.max(dt,.001));this.acceleration.subVectors(this.velocity,s.lastVelocity).divideScalar(Math.max(dt,.001)).clampLength(0,25);this.target.copy(this.acceleration).multiplyScalar(-.00012);this.target.y-=.0005;this.target.clampLength(0,s.limit);
      for(let i=0;i<count;i++){s.velocity.addScaledVector(this.local.subVectors(this.target,s.offset),100*h).multiplyScalar(Math.exp(-18*h));s.offset.addScaledVector(s.velocity,h).clampLength(0,s.limit);}
      s.lastDriver.copy(this.current);s.lastVelocity.copy(this.velocity);this.inverse.setFromRotationMatrix(this.rotationMatrix.extractRotation(s.bone.parent!.matrixWorld)).invert();this.local.copy(s.offset).applyQuaternion(this.inverse);s.bone.position.copy(s.rest).add(this.local);s.bone.updateWorldMatrix(false,true);
    }
  }
  get maxOffset():number{let max=0;for(const s of this.states)max=Math.max(max,s.offset.length());return max;}
}
