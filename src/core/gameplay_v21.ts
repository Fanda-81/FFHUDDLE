export const GAMEPLAY_V21 = {
  normalRun: 0.90,
  normalAnimation: 0.90,
  skills: {
    duck: { peak: 0.60, animation: 1.35 },
    juke: { peak: 1.58, animation: 1.35 },
    spin: { peak: 1.24, animation: 1.32 },
    cut: { peak: 1.32, animation: 1.35 },
    dive: { peak: 1.44, animation: 1.50 },
  },
} as const;

export function skillTuning(name: string) {
  if (name === 'duck') return GAMEPLAY_V21.skills.duck;
  if (name === 'dive') return GAMEPLAY_V21.skills.dive;
  if (name.startsWith('spin_')) return GAMEPLAY_V21.skills.spin;
  if (name.startsWith('cut_') || name === 'stop_45_l' || name === 'stop_45_l_mirror') return GAMEPLAY_V21.skills.cut;
  if (['juke', 'hop_right', 'juke_rl', 'juke_rl_mirror'].includes(name)) return GAMEPLAY_V21.skills.juke;
  return undefined;
}
