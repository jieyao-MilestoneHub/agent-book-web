/**
 * 視窗標題列的兩行字：現在是誰在回答（小晴或導覽），和這一輪有沒有接模型。
 * 這裡只管這兩個元素；什麼時候該換由 assistant-panel.ts 照收到的事件決定，第二行的字由 mode.ts 算。
 */
import type { Role } from '../../lib/assistant/types';
import { h } from '../dom';
import { modeLine, type ModeNow } from './mode';
import { icon } from './render';
import type { Strings } from './strings';

export interface Head {
  roleEl: HTMLElement;
  modeEl: HTMLElement;
  /** 寫上現在是誰在回答。回傳是不是跟原本寫的不一樣。 */
  showRole(role: Role): boolean;
  /** 寫上這一輪的模式；還不知道有沒有接模型（mode 是 null）時整行不顯示。 */
  showMode(now: ModeNow): void;
}

export function createHead(s: Strings): Head {
  const roleEl = h('p', { class: 'aq-role', 'data-assistant-role': '' });
  const modeEl = h('p', { class: 'aq-mode', 'data-assistant-mode': '', hidden: true });
  return {
    roleEl,
    modeEl,
    showRole(role) {
      if (roleEl.dataset.role === role) return false;
      roleEl.dataset.role = role;
      roleEl.replaceChildren(icon(role), s.roles[role]);
      return true;
    },
    showMode(now) {
      modeEl.hidden = !now.mode;
      if (!now.mode) return;
      modeEl.dataset.mode = now.mode;
      modeEl.textContent = modeLine(s, now);
    },
  };
}
