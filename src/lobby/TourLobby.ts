import './tour.css';
import {getStadiumMeta,loadUiLang,type StadiumId} from '../ui/stadiums';
import {openInstallAppDialog} from '../ui/install_app';
import {showTourIntro} from './IntroSplash';
import {TourGlobe} from './TourGlobe3D';
import {mountTourClock,mountTourMusic,tourMarkup,updateTourSelection,type TourDestination} from './TourDashboardHUD';

export class TourLobby {
  private readonly root=document.createElement('section');
  private readonly events=new AbortController();
  private globe?:TourGlobe;
  private stopIntro?:()=>void;
  private disposed=false;
  private selected:StadiumId='xmas';
  private readonly lang=loadUiLang();
  private readonly setClockCity: (id:StadiumId)=>void;
  constructor(container:HTMLElement,private readonly onEnter:(id:StadiumId,destination:TourDestination)=>void){
    this.root.className='tour-lobby';
    this.root.setAttribute('aria-label','世界巡回赛选场');
    this.root.innerHTML=tourMarkup(this.lang);
    container.append(this.root);
    this.setClockCity=mountTourClock(this.root,this.lang,this.events.signal);
    mountTourMusic(this.root,this.lang,this.events.signal);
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
      theme.textContent=this.lang==='zh'?(night?'☀ 日间模式':'☾ 夜间模式'):(night?'☀ DAY MODE':'☾ NIGHT MODE');
    };
    updateTheme();
    this.root.addEventListener('click',event=>{
      const button=(event.target as Element).closest<HTMLButtonElement>('button');
      if(!button||button.disabled||button.getAttribute('aria-disabled')==='true')return;
      if(button.hasAttribute('data-install-app'))openInstallAppDialog(this.lang);
      else if(button===theme){
        night=!night;updateTheme();
        try{localStorage.setItem('ff-tour-theme',night?'night':'day');}catch{}
      }else if(button.dataset.stadium)this.select(button.dataset.stadium as StadiumId);
      else if(button.dataset.shortcut==='featured')this.select('xmas');
      else if(button.dataset.dest)this.enter('xmas',button.dataset.dest as TourDestination);
      else if(button.id==='wm-enter-btn')this.enter(this.selected,'court');
    },{signal:this.events.signal});
    this.stopIntro=showTourIntro(this.root);
  }
  private select(id:StadiumId){
    this.selected=id;updateTourSelection(this.root,id,this.lang);this.setClockCity(id);this.globe?.focusCity(id);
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
