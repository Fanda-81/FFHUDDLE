type WebkitElement=HTMLElement&{webkitRequestFullscreen?:()=>Promise<void>|void};
type WebkitDocument=Document&{webkitFullscreenElement?:Element;webkitExitFullscreen?:()=>Promise<void>|void};
export function installFullscreen(root:HTMLElement):()=>void{
 const abort=new AbortController(),signal=abort.signal;let timer:ReturnType<typeof setTimeout>|undefined;
 const active=()=>document.fullscreenElement||(document as WebkitDocument).webkitFullscreenElement;
 const toast=()=>{let el=document.getElementById('fullscreen-tip');if(!el){el=document.createElement('div');el.id='fullscreen-tip';el.setAttribute('role','status');el.style.cssText='position:fixed;left:5%;right:5%;bottom:max(160px,env(safe-area-inset-bottom));z-index:9999;background:#163f3bea;color:white;padding:14px;border-radius:12px;pointer-events:none;font-size:13px';root.append(el);}el.textContent=(/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1))?'iPhone 浏览器限制网页直接全屏，点 Safari 分享按钮 →「添加到主屏幕」即可永久无边框全屏游玩':'当前浏览器暂不允许全屏，已保持完整视口显示。';clearTimeout(timer);timer=setTimeout(()=>el?.remove(),6500);};
 const enter=async(manual=false)=>{const el=document.documentElement as WebkitElement;try{if(el.requestFullscreen)await el.requestFullscreen();else if(el.webkitRequestFullscreen)await el.webkitRequestFullscreen();else if(manual)toast();}catch{if(manual)toast();}};
 const sync=()=>root.querySelectorAll<HTMLButtonElement>('[data-fullscreen]').forEach(b=>{b.textContent=active()?'⤡':'⛶';b.title=b.ariaLabel=active()?'退出全屏':'进入全屏';b.setAttribute('aria-pressed',String(!!active()));});
 const mount=()=>{const places=[root.querySelector('.right-rail-top')??root.querySelector('.match-nav'),root.querySelector('#wm-enter-btn')?.parentElement];for(const place of places){if(!place||place.querySelector('[data-fullscreen]'))continue;const b=document.createElement('button');b.type='button';b.dataset.fullscreen='1';place.append(b);}sync();};
 const observer=new MutationObserver(records=>{if(records.some(r=>Array.from(r.addedNodes).some(n=>n instanceof Element&&!n.hasAttribute('data-fullscreen'))))mount();});observer.observe(root,{childList:true,subtree:true});mount();
 root.addEventListener('click',e=>{const target=e.target as Element;if(target.closest('[data-fullscreen]')){void(async()=>{try{if(active()){const d=document as WebkitDocument;if(d.exitFullscreen)await d.exitFullscreen();else await d.webkitExitFullscreen?.();}else await enter(true);}catch{}sync();})();}else if(target.closest('#wm-enter-btn')&&!active())void enter();},{signal});
 const changed=()=>{sync();window.dispatchEvent(new Event('resize'));};
 document.addEventListener('fullscreenchange',changed,{signal});document.addEventListener('webkitfullscreenchange',changed,{signal});
 return()=>{abort.abort();observer.disconnect();clearTimeout(timer);document.getElementById('fullscreen-tip')?.remove();};
}
