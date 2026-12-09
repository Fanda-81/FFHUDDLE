/** Rendering-only preferences; never changes simulation or player precision. */
export const QUALITY_KEY='ff-mobile-quality-v1';
export const MOBILE_DPR_MAX = 1.35;
export const QUALITY_LEVELS=[1,MOBILE_DPR_MAX,1.5,2] as const;
export function mobileDevice():boolean {return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)||(matchMedia('(pointer:coarse)').matches&&Math.min(screen.width,screen.height)<=1024);}
export function loadQuality():number{try{const saved=Number(localStorage.getItem(QUALITY_KEY));if(QUALITY_LEVELS.includes(saved as typeof QUALITY_LEVELS[number]))return saved;}catch{}return mobileDevice()?MOBILE_DPR_MAX:2;}
export function saveQuality(value:number):void{try{localStorage.setItem(QUALITY_KEY,String(value));}catch{}}
