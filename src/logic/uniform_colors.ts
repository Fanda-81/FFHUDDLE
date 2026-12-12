/** Input: #RRGGBB player main/accent. Output: deterministic AI main/accent and measured separation.
 * Example: chooseAiUniform({primary:'#ff0000',secondary:'#ffffff'}).
 * Uses linear-sRGB distance AND luminance contrast; reports meetsThresholds instead of promising impossible palettes.
 */
export interface UniformColors { primary:string; secondary:string }
function rgb(hex:string): number[] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('Expected #RRGGBB');
  return [1,3,5].map(i => { const v = parseInt(hex.slice(i,i+2),16)/255; return v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4; });
}
export function colorDistance(a:string,b:string): number { const x=rgb(a),y=rgb(b); return Math.hypot(...x.map((v,i)=>v-y[i])); }
export function contrastRatio(a:string,b:string): number {
  const lum=(c:string)=>rgb(c).reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0), x=lum(a),y=lum(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
export function chooseAiUniform(player:UniformColors, minDistance=0.5, minContrast=3) {
  rgb(player.primary); rgb(player.secondary);
  if (!Number.isFinite(minDistance) || !Number.isFinite(minContrast) || minDistance < 0 || minContrast < 1) throw new RangeError('Invalid thresholds');
  const candidates=['#06142e','#fff4cf','#00e5ff','#ffb300','#ed174c','#451080','#00aa55','#ffffff','#000000'];
  const scored = candidates.map(primary => {
    const distance = Math.min(colorDistance(primary,player.primary),colorDistance(primary,player.secondary));
    const contrast = contrastRatio(primary,player.primary);
    return {primary,distance,contrast,score:Math.min(distance/Math.max(minDistance,1e-9),contrast/minContrast)};
  }).sort((a,b)=>b.score-a.score);
  const best=scored[0], secondary=contrastRatio(best.primary,'#ffffff') >= contrastRatio(best.primary,'#000000') ? '#ffffff' : '#000000';
  return {primary:best.primary,secondary,distance:best.distance,contrast:best.contrast,meetsThresholds:best.distance>=minDistance && best.contrast>=minContrast};
}

export interface ScoreboardContrastStyle {
  bg: string;
  text: string;
  textShadow: string;
  isLight: boolean;
  yiq: number;
}

/** Resolves the dominant jersey color used for scoreboard team pill styling. */
export function getUniformScoreboardPrimary(outfit: { id?: string; jerseyBg: string; accent?: string }): string {
  if (outfit.id === 'green_zebra' && outfit.accent) return outfit.accent;
  return outfit.jerseyBg;
}

/**
 * Computes YIQ perceived brightness for any #RRGGBB jersey primary color:
 * - Light jerseys (white / pale yellow / neon green, YIQ >= 152): dark charcoal text (#111827) + crisp light outline
 * - Dark / rich jerseys: pure white text (#ffffff) + crisp dark drop shadow
 */
export function computeScoreboardContrast(hex: string): ScoreboardContrastStyle {
  const normalized = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#1e293b';
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  const isLight = yiq >= 152;
  return {
    bg: normalized,
    text: isLight ? '#111827' : '#ffffff',
    textShadow: isLight
      ? '0 0 2px rgba(255,255,255,0.9), 0 1px 0 rgba(255,255,255,0.75)'
      : '0 1px 2px rgba(0,0,0,0.65)',
    isLight,
    yiq,
  };
}
