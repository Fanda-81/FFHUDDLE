import type { PlayerIntent, Skill } from '../contracts';
import {GestureRecognizer} from './gesture';
export class InputController {
  private keys=new Set<string>(); private queued?: Skill; private abort=new AbortController();
  private pointer?: number; private origin={x:0,y:0}; private stick={x:0,z:0};
  private gestures=new GestureRecognizer();private brakePulse=false;brake=false;
  constructor(pad: HTMLElement, private knob: HTMLElement,canvas?:HTMLCanvasElement) {
    const signal=this.abort.signal;
    window.addEventListener('keydown',e=>{ if (((e.target as HTMLElement).closest('input,select,textarea') || document.querySelector('dialog[open]'))) return; if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault(); this.keys.add(e.code); if(!e.repeat) {const skill=({KeyQ:'cut_left',KeyE:'cut_right',Space:'juke'} as const)[e.code as 'KeyQ']; if(skill) this.queued=skill;} },{signal});
    window.addEventListener('keyup',e=>this.keys.delete(e.code),{signal});
    window.addEventListener('blur',()=>this.reset(),{signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.reset();},{signal});
    pad.addEventListener('pointerdown',e=>{if(this.pointer!==undefined)return;this.pointer=e.pointerId;this.origin={x:e.clientX,y:e.clientY};pad.setPointerCapture(e.pointerId);e.preventDefault();},{signal});
    pad.addEventListener('pointermove',e=>{if(e.pointerId!==this.pointer)return;const x=e.clientX-this.origin.x,y=e.clientY-this.origin.y,scale=Math.max(1,Math.hypot(x,y)/40);this.stick={x:x/(40*scale),z:y/(40*scale)};this.knob.style.transform=`translate(${this.stick.x*35}px,${this.stick.z*35}px)`;},{signal});
    for(const event of ['pointerup','pointercancel','lostpointercapture'])pad.addEventListener(event,()=>{this.pointer=undefined;this.stick={x:0,z:0};this.knob.style.transform='';},{signal});
    canvas?.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;this.gestures.start(e.pointerId,e.clientX,e.clientY,e.timeStamp);canvas.setPointerCapture(e.pointerId);},{signal});
    canvas?.addEventListener('pointerup',e=>{const command=this.gestures.end(e.pointerId,e.clientX,e.clientY,e.timeStamp);if(command==='brake')this.brakePulse=true;else if(command)this.request(command);},{signal});
    canvas?.addEventListener('pointercancel',e=>this.gestures.cancel(e.pointerId),{signal});
  }
  request(skill: Skill): void {this.queued=skill;}
  requestBrake():void{this.brakePulse=true;}
  sprint=false;
  read(out:PlayerIntent={move:{x:0,z:0},sprint:false}): PlayerIntent {const x=Number(this.keys.has('KeyD')||this.keys.has('ArrowRight'))-Number(this.keys.has('KeyA')||this.keys.has('ArrowLeft'))+this.stick.x; const z=Number(this.keys.has('KeyS')||this.keys.has('ArrowDown'))-Number(this.keys.has('KeyW')||this.keys.has('ArrowUp'))+this.stick.z;const length=Math.max(1,Math.hypot(x,z));const skill=this.queued;this.queued=undefined;out.move.x=x/length;out.move.z=z/length;out.sprint=this.sprint||this.keys.has('ShiftLeft')||this.keys.has('ShiftRight');out.skill=skill;out.brake=this.brake||this.brakePulse||this.keys.has('KeyX');this.brakePulse=false;return out;}
  reset(): void {this.keys.clear();this.queued=undefined;this.pointer=undefined;this.stick={x:0,z:0};this.knob.style.transform='';this.sprint=false;this.brake=false;this.brakePulse=false;this.gestures.cancel();}
  dispose(): void {this.abort.abort();this.reset();}
}
