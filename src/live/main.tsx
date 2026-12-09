import '../ui/style.css';
import './studio.css';
import {installViewport,setViewportFrame} from '../app/viewport';
import {MatchGame} from '../app/match_game';
import {disposeGLTFDecoders} from '../render/gltf_loader';
import {LiveDirector} from './LiveDirector';
import {ownerControlDock} from './OwnerControlDock';

const frame=document.querySelector<HTMLElement>('#app')!;
setViewportFrame(frame);
const stopViewport=installViewport();
try{
  const game=new MatchGame(frame,true);
  const director=new LiveDirector(game,frame);
  const dock=ownerControlDock({
    toggle:()=>director.toggle(),
    playbook:()=>director.demoPlaybook(),
    outfit:()=>director.demoOutfit(),
    defense:()=>director.defense(),
    speed:()=>director.toggleSpeed(),
    frame:()=>{
      frame.dataset.format=frame.dataset.format==='portrait'?'landscape':'portrait';
      window.dispatchEvent(new Event('resize'));
      return frame.dataset.format;
    },
    banner:visible=>director.showBanner(visible),
    tips:visible=>director.showTips(visible),
  });
  const params=new URLSearchParams(location.search);
  if(params.get('autostart')==='1'){director.setRunning(true);dock.setRunning(true);dock.hide();}
  if(params.get('frame')==='portrait'){frame.dataset.format='portrait';window.dispatchEvent(new Event('resize'));}
  void game.start();
  const dispose=()=>{director.dispose();dock.dispose();game.dispose();stopViewport();setViewportFrame();disposeGLTFDecoders();};
  window.addEventListener('pagehide',dispose,{once:true});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  import.meta.hot?.dispose(()=>{window.removeEventListener('pagehide',dispose);dispose();});
}catch(error){
  frame.textContent='无法启动直播球场，请检查浏览器硬件加速。';
  console.error(error);
}
