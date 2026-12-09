export type Point={x:number;y:number};
export class VirtualCursor {
  readonly root=document.createElement('div');
  private readonly badge=document.createElement('span');
  private readonly ring:SVGCircleElement;
  private readonly trail:SVGPolylineElement;
  private readonly trailPoints:Point[]=[];
  point:Point={x:0,y:0};
  tips=true;
  private ripple?:Animation;
  constructor(private readonly frame:HTMLElement){
    this.root.className='studio-pointer';
    this.root.setAttribute('aria-hidden','true');
    this.root.innerHTML=`<svg class="studio-trail" width="1" height="1"><polyline fill="none" /></svg>
      <svg class="studio-arrow" viewBox="0 0 80 92"><path d="M11 10 68 48 43 52 58 76 45 84 30 59 15 76Z" fill="#ff783a" stroke="white" stroke-width="12" stroke-linejoin="round"/><path d="M11 10 68 48 43 52 58 76 45 84 30 59 15 76Z" fill="#ff783a" stroke="#151125" stroke-width="6" stroke-linejoin="round"/><path d="M20 25 48 44" stroke="#ffe8ce" stroke-width="4" stroke-linecap="round"/></svg>
      <svg class="studio-charge" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" pathLength="1" /></svg><i class="studio-ripple"></i>`;
    this.ring=this.root.querySelector('.studio-charge circle')!;
    this.trail=this.root.querySelector('polyline')!;
    this.badge.className='studio-tip';this.root.append(this.badge);frame.append(this.root);
    this.hide();
  }
  place(point:Point){
    this.point=point;
    const rect=this.frame.getBoundingClientRect();
    this.root.style.transform=`translate3d(${point.x-rect.left}px,${point.y-rect.top}px,0)`;
    this.root.classList.toggle('tip-left',point.x>rect.left+rect.width*.58);
    this.root.classList.toggle('tip-above',point.y>rect.bottom-95);
  }
  show(){this.root.hidden=false;}
  hide(){this.root.hidden=true;this.rest();}
  label(text:string){if(this.badge.textContent!==text)this.badge.textContent=text;this.badge.hidden=!this.tips||!text;}
  rest(){this.root.classList.remove('dragging','charging');this.trailPoints.length=0;this.trail.removeAttribute('points');}
  drag(point:Point){
    this.root.classList.add('dragging');this.place(point);
    this.trailPoints.push(point);if(this.trailPoints.length>9)this.trailPoints.shift();
    this.trail.setAttribute('points',this.trailPoints.map(p=>`${p.x-point.x},${p.y-point.y}`).join(' '));
  }
  charge(fraction:number){
    this.root.classList.add('charging');
    this.ring.style.strokeDasharray=`${fraction} 1`;
  }
  click(){
    this.ripple?.cancel();
    this.ripple=this.root.querySelector('.studio-ripple')!.animate([
      {transform:'scale(.2)',opacity:1},{transform:'scale(2.6)',opacity:0}
    ],{duration:340,easing:'ease-out'});
    this.root.querySelector('.studio-arrow')!.animate([{scale:'.79'},{scale:'1'}],{duration:185});
  }
  dispose(){this.ripple?.cancel();this.root.remove();}
}
