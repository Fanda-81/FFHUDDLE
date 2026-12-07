import type { MotionKind } from '../contracts';
export const FEATURE_STRIDE=20;
export interface MotionIndex {
  version:1; sourceSha256:string; manifestSha256:string; featuresSha256:string; sourceBytes:number; sampleHz:number; stride:20;
  rowCount:number; clips:{name:MotionKind;duration:number;start:number;count:number;locomotion:boolean}[];
  soles:{mesh:string;vertexCount:number;indices:number[]}[];
  cloth?:{name:string;driver:string;maxOffsetM:number}[];
}
export interface MotionDatabase { index:MotionIndex; features:Float32Array; locomotionRows:Uint32Array }
export function createDatabase(index:MotionIndex,buffer:ArrayBuffer):MotionDatabase{
  if(index.version!==1||index.stride!==FEATURE_STRIDE||buffer.byteLength!==index.rowCount*FEATURE_STRIDE*4)throw new Error('动作索引格式或长度不匹配，请重新运行 assets:prepare');
  const features=new Float32Array(buffer),rows:number[]=[];
  for(const clip of index.clips){if(clip.start<0||clip.count<1||clip.start+clip.count>index.rowCount)throw new Error('动作索引范围异常');if(clip.locomotion)for(let i=clip.start;i<clip.start+clip.count;i++)rows.push(i);}
  for(const value of features)if(!Number.isFinite(value))throw new Error('动作特征存在非有限值');
  if(!rows.length)throw new Error('缺少基础移动索引');return {index,features,locomotionRows:new Uint32Array(rows)};
}
/** Query uses reusable buffers. Returned row is an index, never a newly allocated pose object. */
export function matchDatabase(db:MotionDatabase,speed:number,turn:number,feet:Float32Array,velocity:Float32Array,current?:MotionKind):number{
  let best=db.locomotionRows[0],bestCost=Infinity;const data=db.features;
  const sin=Math.sin(turn),cos=Math.cos(turn);
  for(const row of db.locomotionRows){const o=row*FEATURE_STRIDE,clip=db.index.clips[data[o]],dv=data[o+2]-speed;
    let cost=dv*dv*2.5+(data[o+3]-turn)**2*.15+(current && clip.name!==current ? 0.45 : 0);
    for(let i=0;i<6;i++){cost+=(data[o+4+i]-feet[i])**2*.9+(data[o+10+i]-velocity[i])**2*.025;}
    cost+=((data[o+16]-sin*speed*.2)**2+(data[o+17]-cos*speed*.2)**2+(data[o+18]-sin*speed*.5)**2+(data[o+19]-cos*speed*.5)**2)*.6;
    if(cost<bestCost){bestCost=cost;best=row;}
  }return best;
}
