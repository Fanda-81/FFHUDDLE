export const GODOT_RECEPTION_MOTIONS = [
  'catch_turn', 'catch_low_alt', 'catch_jump_alt', 'catch_jump_open', 'catch_one_left',
  'catch_dive_left', 'catch_dive_right', 'catch_sideline_left', 'catch_sideline_right',
  'catch_cut_left', 'catch_cut_right',
] as const;

export type GodotReceptionMotion = typeof GODOT_RECEPTION_MOTIONS[number];
export type GodotPreviewMotion = `godot_${string}`;
