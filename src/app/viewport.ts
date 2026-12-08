export const viewportWidth=()=>Math.round(Math.min(innerWidth,window.visualViewport?.width??innerWidth));
export const viewportHeight=()=>Math.round(Math.min(innerHeight,window.visualViewport?.height??innerHeight));
export function installViewport():()=>void{
 const sync=()=>{document.documentElement.style.setProperty('--app-height',viewportHeight()+'px');document.documentElement.style.setProperty('--app-width',viewportWidth()+'px');};
 const visual=()=>{sync();window.dispatchEvent(new Event('resize'));};
 sync();window.addEventListener('resize',sync);window.visualViewport?.addEventListener('resize',visual);window.visualViewport?.addEventListener('scroll',visual);
 return()=>{window.removeEventListener('resize',sync);window.visualViewport?.removeEventListener('resize',visual);window.visualViewport?.removeEventListener('scroll',visual);};
}
