import { DEFENSE_CONTROL, interceptionGrade } from '../core/defense_control';
import type { InterceptionFeedback, InterceptionPrompt } from '../core/sim/match_rules';
import './interception_qte.css';

export class InterceptionQTE {
  private readonly root = document.createElement('div');
  private readonly dot = document.createElement('div');
  private readonly button = document.createElement('button');
  private readonly hint = document.createElement('small');
  private readonly feedback = document.createElement('div');
  private readonly events = new AbortController();
  private activeId?: number;
  private soundedId?: number;
  private feedbackId?: number;
  private feedbackTimer?: number;

  constructor(parent: HTMLElement, private readonly respond: (id: number) => void, private readonly cue: () => void) {
    this.root.className = 'int-qte';
    this.dot.className = 'int-qte-dot';
    this.button.className = 'int-qte-hit';
    this.button.type = 'button';
    this.button.setAttribute('aria-label', '抄截');
    this.button.innerHTML = '<b>抄截</b>';
    this.button.append(this.hint);
    this.feedback.className = 'int-qte-feedback';
    this.feedback.setAttribute('role', 'status');
    this.dot.append(this.button);
    this.root.append(this.dot, this.feedback);
    parent.append(this.root);
    this.hide();
    this.feedback.hidden = true;
    this.button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.activeId === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      this.respond(this.activeId);
    }, { signal: this.events.signal });
    this.button.addEventListener('click', (event) => {
      if (event.detail === 0 && this.activeId !== undefined) this.respond(this.activeId);
    }, { signal: this.events.signal });
  }

  show(prompt: InterceptionPrompt, elapsed: number, x: number, y: number, key: string): void {
    if (this.soundedId !== prompt.id) {
      this.soundedId = prompt.id;
      this.cue();
    }
    this.activeId = prompt.id;
    const remaining = prompt.at - elapsed;
    const ratio = Math.max(0, Math.min(1, remaining / prompt.window));
    this.root.dataset.active = 'true';
    this.dot.hidden = false;
    this.dot.style.transform = `translate3d(${x}px,${y}px,0)`;
    this.dot.style.setProperty('--int-scale', String(1 + 1.6 * ratio));
    this.dot.dataset.perfect = String(interceptionGrade(remaining) === 'perfect' && remaining >= -DEFENSE_CONTROL.lateTime);
    const hint = key ? `[${key}]` : '';
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
  }

  showResult(result: InterceptionFeedback, x: number, y: number): void {
    if (this.feedbackId === result.id) return;
    this.feedbackId = result.id;
    window.clearTimeout(this.feedbackTimer);
    this.feedback.hidden = true;
    this.feedback.dataset.outcome = result.outcome;
    this.feedback.textContent = result.outcome === 'interception' ? `${result.grade.toUpperCase()} 抄截！`
      : result.outcome === 'breakup' ? 'GOOD 拍飞！' : result.tooEarly ? 'TOO EARLY' : 'MISS';
    this.feedback.style.left = `${x}px`;
    this.feedback.style.top = `${y}px`;
    this.feedback.hidden = false;
    this.feedbackTimer = window.setTimeout(() => { this.feedback.hidden = true; }, 680);
  }

  hide(hideFeedback = false): void {
    this.activeId = undefined;
    this.root.dataset.active = 'false';
    this.dot.hidden = true;
    if (hideFeedback) this.feedback.hidden = true;
  }

  dispose(): void {
    this.events.abort();
    window.clearTimeout(this.feedbackTimer);
    this.root.remove();
  }
}
