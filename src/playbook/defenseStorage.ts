import {normalizeDefense,type CustomDefensivePlay} from './customDefenseTypes';
const KEY='ff.customDefense.v1';
export function loadDefenses():CustomDefensivePlay[] {
  try {
    const data=JSON.parse(localStorage.getItem(KEY)??'[]');
    return data.flatMap((p:CustomDefensivePlay)=>{try{return [normalizeDefense(p)]}catch{return []}});
  }catch{return []}
}
export function saveDefense(p:CustomDefensivePlay){
  const clean=normalizeDefense(p);
  localStorage.setItem(KEY,JSON.stringify([clean,...loadDefenses().filter(d=>d.id!==p.id)]));
  return clean;
}
export function removeDefense(id:string){
  localStorage.setItem(KEY,JSON.stringify(loadDefenses().filter(d=>d.id!==id)));
}
