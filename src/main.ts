import './ui/style.css';
import { Game } from './app/game';
import {MatchGame} from './app/match_game';
const container=document.querySelector<HTMLElement>('#app')!;
let game:Game|MatchGame|undefined;
try{game=new URLSearchParams(location.search).get('mode')==='training'?new Game(container):new MatchGame(container);void game.start();}catch(error){container.innerHTML='<div class="loading"><h2>无法启动 3D 球场</h2><p>请开启浏览器硬件加速后重试。</p></div>';console.error(error);}
window.addEventListener('pagehide',()=>game?.dispose(),{once:true});
// A page restored from back/forward cache must rebuild its disposed GPU context.
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(import.meta.hot)import.meta.hot.dispose(()=>game?.dispose());
