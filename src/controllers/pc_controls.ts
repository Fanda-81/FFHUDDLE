export const DEFAULT_KEYS = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  first: 'KeyQ', second: 'KeyW', third: 'KeyE', fourth: 'KeyR', rusher: 'KeyF',
  evade: 'Digit1', sprint: 'Digit2', playbook: 'Digit3', camera: 'Digit4', action: 'Space', throwAway: 'KeyT',
} as const;
export type KeyAction = keyof typeof DEFAULT_KEYS;
export type KeyBindings = Record<KeyAction, string>;
export const WASD_KEYS: KeyBindings = {
  ...DEFAULT_KEYS, up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
  first: 'KeyZ', second: 'KeyX', third: 'KeyC', fourth: 'KeyV', sprint: 'ShiftLeft',
};
export const KEY_ACTIONS = Object.keys(DEFAULT_KEYS) as KeyAction[];
const targetActions = ['first', 'second', 'third', 'fourth'] as const;
const offenseSlots = [2, 1, 3, 4] as const;
const defenseSlots = [1, 3, 4, 2] as const;
const BINDINGS_KEY = 'ff.pc.bindings.v1';
const MODE_KEY = 'ff.pc.mode.v1';

export function keyLabel(code: string): string {
  return ({ ArrowUp:'↑', ArrowDown:'↓', ArrowLeft:'←', ArrowRight:'→', Space:'空格',
    ShiftLeft:'左 Shift', ShiftRight:'右 Shift', Tab:'Tab', Period:'.', Minus:'−', Equal:'+' } as Record<string, string>)[code]
    ?? code.replace(/^(Key|Digit|Numpad)/, '');
}
export function boundTarget(code: string, keys: KeyBindings, defense: boolean, passerSlot = 0): number | undefined {
  if (defense && code === keys.rusher) return 0;
  const ordinal = targetActions.findIndex((action) => keys[action] === code);
  if (ordinal < 0) return undefined;
  const slot = (defense ? defenseSlots : offenseSlots)[ordinal];
  return !defense && slot === passerSlot ? 0 : slot;
}
export function boundSlotLabel(slot: number, keys: KeyBindings, defense: boolean, passerSlot = 0): string | undefined {
  if (defense && slot === 0) return keyLabel(keys.rusher);
  const action = targetActions.find((action) => boundTarget(keys[action], keys, defense, passerSlot) === slot);
  return action ? keyLabel(keys[action]) : undefined;
}
export function remapKey(keys: KeyBindings, action: KeyAction, code: string): KeyBindings {
  if (!/^(?:Key[A-Z]|Digit\d|Arrow(?:Up|Down|Left|Right)|Numpad(?:\d|Add|Subtract|Enter)|Space|Tab|Shift(?:Left|Right)|Enter|Period|Comma|Slash|Minus|Equal|Bracket(?:Left|Right)|Semicolon|Quote|Backslash|Backquote)$/.test(code)) return keys;
  const other = KEY_ACTIONS.find((key) => key !== action && keys[key] === code);
  return { ...keys, ...(other ? { [other]: keys[action] } : {}), [action]: code };
}
export function loadKeys(): KeyBindings {
  try {
    const value = JSON.parse(localStorage.getItem(BINDINGS_KEY) ?? '{}');
    const keys = Object.fromEntries(KEY_ACTIONS.map((action) => [action, value[action] ?? DEFAULT_KEYS[action]])) as KeyBindings;
    if (new Set(Object.values(keys)).size === KEY_ACTIONS.length && KEY_ACTIONS.every((a) => typeof keys[a] === 'string' && remapKey(keys,a,keys[a]) !== keys)) return keys;
  } catch { /* storage unavailable */ }
  return { ...DEFAULT_KEYS };
}
export function savedControlMode(): 'keyboard' | 'sticks' {
  try { return localStorage.getItem(MODE_KEY) === 'sticks' ? 'sticks' : 'keyboard'; }
  catch { return 'keyboard'; }
}
export function saveControlSettings(keys: KeyBindings, mode: 'keyboard' | 'sticks'): void {
  try {
    localStorage.setItem(BINDINGS_KEY, JSON.stringify(keys));
    localStorage.setItem(MODE_KEY, mode);
  } catch { /* gameplay remains available without storage */ }
}
