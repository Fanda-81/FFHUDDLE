import {installViewport} from './app/viewport';
import {installFullscreen} from './ui/fullscreen';
const stopViewport=installViewport();
import './ui/style.css';
import {disposeGLTFDecoders} from './render/gltf_loader';
import { Game } from './app/game';
import {MatchGame} from './app/match_game';
const container=document.querySelector<HTMLElement>('#app')!;
const stopFullscreen=installFullscreen(container);
let game:Game|MatchGame|undefined;
try{game=new URLSearchParams(location.search).get('mode')==='training'?new Game(container):new MatchGame(container);void game.start();}catch(error){container.innerHTML='<div class="loading"><h2>无法启动 3D 球场</h2><p>请开启浏览器硬件加速后重试。</p></div>';console.error(error);}
const owner=new URLSearchParams(location.search).get('owner')==='ff81';
try {
  if(owner)localStorage.setItem('ff-owner','ff81');
  if(owner||localStorage.getItem('ff-owner')==='ff81')addStudioShortcut();
}catch{if(owner)addStudioShortcut();}
function addStudioShortcut(){
  const link=document.createElement('a');
  link.href=new URL('./live.html',location.href).href;
  link.textContent='专属直播入口';
  link.style.cssText='position:absolute;top:clamp(56px,10vh,104px);left:max(12px,env(safe-area-inset-left));z-index:14;background:#fff1cb;color:#1b1230;border:2px solid #1b1230;padding:5px 9px;border-radius:7px;font-weight:900;font-size:12px;text-decoration:none';
  container.append(link);
}
window.addEventListener('pagehide',()=>{game?.dispose();stopViewport();stopFullscreen();disposeGLTFDecoders();},{once:true});
// A page restored from back/forward cache must rebuild its disposed GPU context.
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(import.meta.hot)import.meta.hot.dispose(()=>{game?.dispose();stopViewport();stopFullscreen();disposeGLTFDecoders();});
