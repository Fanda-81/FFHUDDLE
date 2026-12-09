export interface OwnerActions {
  toggle():boolean; playbook():void; outfit():void; defense():void; speed():number; frame():string;
  banner(visible:boolean):void; tips(visible:boolean):void;
}
export function ownerControlDock(actions:OwnerActions){
  const root=document.createElement('aside');root.className='studio-dock';root.dataset.ownerDock='';
  root.setAttribute('aria-label','FF 主理人专属中控台');
  const title=document.createElement('h2');title.textContent='FF 主理人中控台';root.append(title);
  const button=(label:string,act:(button:HTMLButtonElement)=>void)=>{
    const el=document.createElement('button');el.type='button';el.textContent=label;el.onclick=()=>act(el);root.append(el);return el;
  };
  const power=button('▶ 启动自动直播',el=>setRunning(actions.toggle(),el));
  button('📋 立即演示选战术',()=>actions.playbook());
  button('👕 插播 12 秒换装秀',()=>actions.outfit());
  button('🛡 切防守演练',()=>actions.defense());
  button('🐢 0.75x 教学慢放',el=>el.textContent=actions.speed()===.75?'⚡ 1.0x 实战':'🐢 0.75x 教学慢放');
  button('📐 切 9:16 竖屏画框',el=>el.textContent=actions.frame()==='portrait'?'📐 切 16:9 横屏画框':'📐 切 9:16 竖屏画框');
  for(const [text,act] of [['直播字幕',actions.banner],['指针提示',actions.tips]] as const){
    const label=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';check.checked=true;check.onchange=()=>act(check.checked);
    label.append(check,text);root.append(label);
  }
  button('隐身 · F9 恢复',()=>root.hidden=true);
  const key=(event:KeyboardEvent)=>{if(event.code==='F9'){event.preventDefault();if(!event.repeat)root.hidden=!root.hidden;}};
  window.addEventListener('keydown',key,{capture:true});
  document.body.append(root);
  function setRunning(on:boolean,el=power){el.textContent=on?'⏸ 暂停自动直播':'▶ 启动自动直播';}
  return {setRunning,hide:()=>root.hidden=true,dispose(){window.removeEventListener('keydown',key,{capture:true});root.remove();}};
}
