import { DEFAULT_KEYS, KEY_ACTIONS, keyLabel, remapKey, WASD_KEYS, type KeyAction } from '../controllers/pc_controls';
import type { MatchInput } from '../controllers/match_input';

const labels: Record<KeyAction, string> = {
  up:'向上移动', down:'向下移动', left:'向左移动', right:'向右移动',
  first:'X / CB1', second:'C / SS', third:'Y / FS', fourth:'Z / CB2', rusher:'切换冲传手',
  evade:'鸭子步 / 闪避', sprint:'冲刺', playbook:'战术簿', camera:'镜头档位', action:'开球 / 接球 / 拔旗', throwAway:'弃球出界',
};

export function bindPcSettings(host: HTMLElement, input: MatchInput, signal: AbortSignal): void {
  host.innerHTML = `
    <label>PC 操作模式<select data-control-mode><option value="keyboard">全键盘</option><option value="sticks">虚拟摇杆</option></select></label>
    <details><summary>自定义按键</summary>
      <div class="keybind-grid">${KEY_ACTIONS.map((action) => `<button type="button" data-key-action="${action}"><span>${labels[action]}</span><kbd></kbd></button>`).join('')}</div>
      <p data-key-status aria-live="polite"></p>
      <div class="panel-actions"><button type="button" data-control-preset="default">恢复默认（QQ飞车 / LOL）</button><button type="button" data-control-preset="wasd">经典 WASD</button></div>
    </details>`;
  let pending: KeyAction | undefined;
  const status = host.querySelector('[data-key-status]')!;
  const mode = host.querySelector<HTMLSelectElement>('[data-control-mode]')!;
  const paint = () => {
    mode.value = input.isPcMode ? 'keyboard' : 'sticks';
    mode.disabled = input.touchOnly;
    host.querySelectorAll<HTMLButtonElement>('[data-key-action]').forEach((button) => {
      const action = button.dataset.keyAction as KeyAction;
      button.querySelector('kbd')!.textContent = action === pending ? '…' : keyLabel(input.bindings[action]);
    });
  };
  host.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (button?.dataset.keyAction) {
      pending = button.dataset.keyAction as KeyAction;
      status.textContent = '请按下新按键，Esc 取消';
    } else if (button?.dataset.controlPreset) {
      input.configure(button.dataset.controlPreset === 'wasd' ? { ...WASD_KEYS } : { ...DEFAULT_KEYS });
      pending = undefined;
      status.textContent = '已应用预设';
    }
    paint();
  }, { signal });
  mode.addEventListener('change', () => input.configure(input.bindings, mode.value === 'keyboard'), { signal });
  window.addEventListener('keydown', (event) => {
    if (!pending || event.repeat) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.code === 'Escape') {
      pending = undefined;
      status.textContent = '已取消';
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      const next = remapKey(input.bindings, pending, event.code);
      if (next === input.bindings) {
        status.textContent = '这个键不能绑定，请换一个';
        return;
      }
      const swapped = Object.values(input.bindings).includes(event.code) && input.bindings[pending] !== event.code;
      input.configure(next);
      pending = undefined;
      status.textContent = swapped ? '已保存，并互换冲突键位' : '已保存';
    }
    paint();
  }, { signal, capture: true });
  paint();
}
