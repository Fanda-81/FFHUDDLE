/** Right-stick vocabulary, independent of the DOM. Stroke history is bounded. */
export type StickGesture='tap'|'left'|'right'|'up'|'down'|'left_left'|'right_right'|'left_right'|'right_left'|'up_up'|'down_down'|'circle_cw'|'circle_ccw'|'duck_start'|'duck_end';
type Direction='left'|'right'|'up'|'down';
export class StickRecognizer {
  private points:{x:number;y:number}[]=[];private startTime=0;private down=false;private held=false;private pending?:{direction:Direction;time:number};private output:StickGesture[]=[];
  start(x:number,y:number,time:number):void{this.down=true;this.held=false;this.startTime=time;this.points=[{x,y}];}
  move(x:number,y:number,time:number):void{if(!this.down)return;const last=this.points.at(-1)!;if(Math.hypot(x-last.x,y-last.y)>3){this.points.push({x,y});if(this.points.length>96)this.points.splice(1,1);}this.tick(time);}
  tick(time:number):void{
    if(this.pending&&time-this.pending.time>250){this.pending=undefined;}
    if(this.down&&!this.held&&time-this.startTime>350){const a=this.points[0],b=this.points.at(-1)!;if(b.y-a.y>25&&Math.abs(b.x-a.x)<(b.y-a.y)*.8){this.pending=undefined;this.held=true;this.output.push('duck_start');}}
  }
  end(x:number,y:number,time:number):void{
    if(!this.down)return;this.move(x,y,time);this.down=false;
    if(this.held){this.output.push('duck_end');return;}
    const a=this.points[0],b=this.points.at(-1)!,distance=Math.hypot(b.x-a.x,b.y-a.y);
    let turn=0,length=0,previous:number|undefined;
    for(let i=1;i<this.points.length;i++){const p=this.points[i-1],q=this.points[i],dx=q.x-p.x,dy=q.y-p.y,angle=Math.atan2(dy,dx);length+=Math.hypot(dx,dy);if(previous!==undefined)turn+=Math.atan2(Math.sin(angle-previous),Math.cos(angle-previous));previous=angle;}
    if(length>110&&Math.abs(turn)>4.5&&distance<length*.4){this.pending=undefined;this.output.push(turn>0?'circle_cw':'circle_ccw');return;}
    // Detect a reversal inside a single continuous stroke as well as across two swipes.
    if(this.points.length>2){let peak=this.points[0];for(const p of this.points)if(Math.abs(p.x-a.x)>Math.abs(peak.x-a.x))peak=p;if(Math.abs(peak.x-a.x)>27&&Math.abs(b.x-peak.x)>27&&(peak.x-a.x)*(b.x-peak.x)<0){this.pending=undefined;this.output.push(peak.x>a.x?'right_left':'left_right');return;}}
    if(distance<20){if(time-this.startTime<300)this.output.push('tap');return;}
    const dx=b.x-a.x,dy=b.y-a.y,direction:Direction=Math.abs(dx)>Math.abs(dy)?dx<0?'left':'right':dy<0?'up':'down';
    if(this.pending&&time-this.pending.time<=250){const combo=this.pending.direction+'_'+direction;if(['left_left','right_right','left_right','right_left','up_up','down_down'].includes(combo)){this.output.push(combo as StickGesture);this.pending=undefined;return;}}
    this.output.push(direction);this.pending={direction,time};
  }
  read(time:number):StickGesture|undefined{this.tick(time);return this.output.shift();}
  reset():void{this.points=[];this.down=false;this.held=false;this.pending=undefined;this.output=[];}
}
