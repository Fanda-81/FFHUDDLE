import './ui/style.css';
import {installViewport} from './app/viewport';
import {installFullscreen} from './ui/fullscreen';
import type {MatchGame,MatchEntryOptions} from './app/match_game';
import type {Game} from './app/game';
import type {TourLobby} from './lobby/TourLobby';

const container=document.querySelector<HTMLElement>('#app')!;
const stopViewport=installViewport();
const stopFullscreen=installFullscreen(container);
const params=new URLSearchParams(location.search);
let game:Game|MatchGame|undefined;
let lobby:TourLobby|undefined;
let clearDecoders:(()=>void)|undefined;
let generation=0;

function addStudioShortcut(){
  let owner=params.get('owner')==='ff81';
  try{
    if(owner)localStorage.setItem('ff-owner','ff81');
    owner ||= localStorage.getItem('ff-owner')==='ff81';
  }catch{}
  if(!owner)return;
  const link=document.createElement('a');
  link.href=new URL('./live.html',location.href).href;
  link.textContent='专属直播入口';
  link.style.cssText='position:absolute;top:clamp(56px,10vh,104px);left:max(12px,env(safe-area-inset-left));z-index:32;background:#fff1cb;color:#1b1230;border:2px solid #1b1230;padding:5px 9px;border-radius:7px;font-weight:900;font-size:12px;text-decoration:none';
  container.append(link);
}
function showLoading(){
  container.innerHTML='<div class="loading" role="status"><h2>FF-HUDDLE</h2><p>正在准备球场…</p></div>';
}
function showError(error:unknown){
  container.innerHTML='<div class="loading"><h2>无法启动 3D 球场</h2><p>请开启浏览器硬件加速后重试。</p></div>';
  console.error(error);
}
function clearView(){
  lobby?.dispose();lobby=undefined;
  game?.dispose();game=undefined;
  clearDecoders?.();clearDecoders=undefined;
  container.replaceChildren();
}
async function openLobby(){
  const request=++generation;
  clearView();
  try{
    const {TourLobby}=await import('./lobby/TourLobby');
    if(request!==generation)return;
    lobby=new TourLobby(container,(stadium,destination)=>void openMatch({stadium,destination}));
    addStudioShortcut();
  }catch(error){if(request===generation)showError(error);}
}
async function openMatch(entry?:MatchEntryOptions){
  const request=++generation;
  clearView();showLoading();
  try{
    const [{disposeGLTFDecoders},matchModule]=await Promise.all([
      import('./render/gltf_loader'),
      params.get('mode')==='training'?import('./app/game'):import('./app/match_game'),
    ]);
    if(request!==generation)return;
    clearDecoders=disposeGLTFDecoders;
    game='Game' in matchModule?new matchModule.Game(container):new matchModule.MatchGame(container,false,{...entry,onReturnToLobby:()=>void openLobby()});
    addStudioShortcut();
    void game.start();
  }catch(error){if(request===generation)showError(error);}
}
const invite=params.get('room');
const direct=params.get('mode')==='training'||params.get('quickplay')==='1'||params.has('skipMap')||
  params.has('side')||params.has('capture')||params.has('showSettlement')||params.get('autoplay')==='loop'||
  (invite!==null&&/^[A-HJ-NP-Z2-9]{4}$/i.test(invite));
if(direct)void openMatch();
else void openLobby();
function dispose(){generation++;clearView();stopViewport();stopFullscreen();}
window.addEventListener('pagehide',dispose,{once:true});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(import.meta.hot)import.meta.hot.dispose(dispose);
