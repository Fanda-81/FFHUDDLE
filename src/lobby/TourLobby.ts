import './tour.css';
import {getStadiumMeta,loadUiLang,type StadiumId} from '../ui/stadiums';
import {showTourIntro} from './IntroSplash';
import {TourGlobe} from './TourGlobe3D';
import {animateTourDigits,tourMarkup,updateTourSelection,type TourDestination} from './TourDashboardHUD';

export class TourLobby {
  private readonly root=document.createElement('section');
  private readonly events=new AbortController();
  private globe?:TourGlobe;
  private stopIntro?:()=>void;
  private disposed=false;
  private selected:StadiumId='xmas';
  private readonly lang=loadUiLang();
  constructor(container:HTMLElement,private readonly onEnter:(id:StadiumId,destination:TourDestination)=>void){
    this.root.className='tour-lobby';
    this.root.setAttribute('aria-label','世界巡回赛选场');
    this.root.innerHTML=tourMarkup(this.lang);
    container.append(this.root);
    const host=this.root.querySelector<HTMLElement>('[data-globe]')!;
    try{this.globe=new TourGlobe(host,id=>this.select(id));}
    catch{host.classList.add('tour-static-globe');host.textContent='FF-HUDDLE';}
    updateTourSelection(this.root,this.selected,this.lang);
    const theme=this.root.querySelector<HTMLButtonElement>('[data-theme]')!;
    let night=false;
    try{night=localStorage.getItem('ff-tour-theme')==='night';}catch{}
    const updateTheme=()=>{
      this.root.classList.toggle('tour-night',night);
      theme.setAttribute('aria-pressed',String(night));
      theme.textContent=this.lang==='zh'?(night?'☀ 日间潮流':'☾ 夜间霓虹'):(night?'☀ DAY MODE':'☾ NEON NIGHT');
    };
    updateTheme();
    this.root.addEventListener('click',event=>{
      const button=(event.target as Element).closest<HTMLButtonElement>('button');
      if(!button||button.disabled)return;
      if(button===theme){
        night=!night;updateTheme();
        try{localStorage.setItem('ff-tour-theme',night?'night':'day');}catch{}
      }else if(button.dataset.stadium)this.select(button.dataset.stadium as StadiumId);
      else if(button.dataset.shortcut==='featured')this.select('xmas');
      else if(button.dataset.dest)this.enter('xmas',button.dataset.dest as TourDestination);
      else if(button.id==='wm-enter-btn')this.enter(this.selected,'court');
    },{signal:this.events.signal});
    this.stopIntro=showTourIntro(this.root,()=>{
      if(this.disposed)return;
      this.root.classList.add('tour-revealed');animateTourDigits(this.root);
    });
  }
  private select(id:StadiumId){
    this.selected=id;updateTourSelection(this.root,id,this.lang);this.globe?.focusCity(id);
  }
  private enter(id:StadiumId,destination:TourDestination){
    if(this.disposed||getStadiumMeta(id).locked)return;
    this.dispose();this.onEnter(id,destination);
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.events.abort();this.stopIntro?.();this.globe?.dispose();this.globe=undefined;this.root.remove();
  }
}
