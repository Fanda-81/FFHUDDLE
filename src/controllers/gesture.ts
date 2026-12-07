import type {Skill} from '../contracts';
export type GestureCommand=Skill|'brake';
/** Bounded pointer classifier. Joystick/UI pointers never enter this recognizer. */
export class GestureRecognizer {
  private active?:{id:number;x:number;y:number;time:number};private lastTap?:{x:number;y:number;time:number};
  start(id:number,x:number,y:number,time:number):void{if(!this.active)this.active={id,x,y,time};}
  end(id:number,x:number,y:number,time:number):GestureCommand|undefined{
    const start=this.active;if(!start||start.id!==id)return;this.active=undefined;const dx=x-start.x,dy=y-start.y,elapsed=time-start.time,d=Math.hypot(dx,dy);
    if(elapsed>750){this.lastTap=undefined;return;}
    if(d>=48){this.lastTap=undefined;if(Math.abs(dx)>Math.abs(dy)*1.3)return dx<0?'cut_left':'cut_right';if(dy>55&&dy>Math.abs(dx)*1.3)return 'brake';return;}
    if(d<15&&elapsed<220){const previous=this.lastTap;this.lastTap={x,y,time};if(previous&&time-previous.time<300&&Math.hypot(x-previous.x,y-previous.y)<60){this.lastTap=undefined;return 'juke';}}
  }
  cancel(id?:number):void{if(id===undefined||id===this.active?.id)this.active=undefined;this.lastTap=undefined;}
}
