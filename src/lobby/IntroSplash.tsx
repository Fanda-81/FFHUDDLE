const key='ff-tour-intro-seen';
/** A CSS/SVG intro with no additional WebGL context. Returns a synchronous skip/cleanup. */
export function showTourIntro(root:HTMLElement,onComplete:()=>void):()=>void {
  try {
    if(sessionStorage.getItem(key)||matchMedia('(prefers-reduced-motion: reduce)').matches){onComplete();return ()=>{};}
    sessionStorage.setItem(key,'1');
  }catch{if(matchMedia('(prefers-reduced-motion: reduce)').matches){onComplete();return ()=>{};}}
  const splash=document.createElement('button');
  splash.className='tour-intro';splash.type='button';splash.setAttribute('aria-label','跳过开场');
  splash.innerHTML=`
    <div class="tour-charge">
      <svg viewBox="0 0 260 260" aria-hidden="true">
        <defs>
          <clipPath id="tour-energy-clip"><circle cx="130" cy="130" r="89"/></clipPath>
          <path id="tour-energy-orbit" d="M29 129a101 101 0 1 1 202 0a101 101 0 1 1-202 0"/>
        </defs>
        <g clip-path="url(#tour-energy-clip)"><rect class="tour-energy" x="40" y="40" width="180" height="180" fill="#ff552d"/></g>
        <g fill="none" stroke="#aa72ff" stroke-width="2">
          <circle cx="130" cy="130" r="89"/><ellipse cx="130" cy="130" rx="54" ry="89"/>
          <ellipse cx="130" cy="130" rx="22" ry="89"/><path d="M41 130h178M52 88q78 33 156 0M52 172q78-33 156 0"/>
        </g>
        <text fill="white" font-size="20" font-weight="950" letter-spacing="2"><textPath href="#tour-energy-orbit">FF-HUDDLE • 2026 • WORLD TOUR •</textPath></text>
      </svg>
      <strong>00%</strong><small>点击跳过</small>
    </div>
    <i class="tour-burst"></i><i class="tour-burst"></i><i class="tour-burst"></i><i class="tour-burst"></i>`;
  root.append(splash);splash.focus({preventScroll:true});
  const counter=splash.querySelector('strong')!;
  let raf=0,finished=false,revealed=false;
  const reveal=()=>{if(!revealed){revealed=true;onComplete();}};
  const start=performance.now();
  const close=()=>{
    if(finished)return;
    finished=true;cancelAnimationFrame(raf);splash.remove();reveal();
  };
  const run=(now:number)=>{
    const elapsed=now-start;counter.textContent=String(Math.min(100,Math.floor(elapsed/12))).padStart(2,'0')+'%';
    if(elapsed>=1880){splash.classList.add('burst-done');reveal();}
    if(elapsed>=2320)close();else raf=requestAnimationFrame(run);
  };
  splash.addEventListener('click',close,{once:true});
  splash.addEventListener('keydown',event=>{if(event.key==='Escape')close();});
  raf=requestAnimationFrame(run);
  return close;
}
