export const GODOT_RECEPTION_MOTIONS = [
  'catch_turn', 'catch_low_alt', 'catch_jump_alt', 'catch_jump_open', 'catch_one_left',
  'catch_dive_left', 'catch_dive_right', 'catch_sideline_left', 'catch_sideline_right',
  'catch_cut_left', 'catch_cut_right',
] as const;

/** Extra gameplay sibling clips from godot-motion-v1/catalogue.json promoted to active match rotation. */
export const GODOT_EXTRA_GAMEPLAY_MOTIONS = [
  'godot_FB_30dd9eb407', // 后撤步转身追击2
  'godot_FB_65b60a9a88', // 外接手开球前姿势 QB在左
  'godot_FB_8b9b03dfa0', // 鸭子步2
  'godot_Celebration02',
  'godot_Celebration03',
  'godot_Celebration04',
  'godot_Celebration05',
  'godot_Celebration06',
] as const;

export type GodotReceptionMotion = typeof GODOT_RECEPTION_MOTIONS[number];
export type GodotPreviewMotion = `godot_${string}`;
