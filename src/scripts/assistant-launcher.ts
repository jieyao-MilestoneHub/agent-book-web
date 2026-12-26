/**
 * 三個入口：選一句話問小晴、右緣的泡泡角、/ 鍵。UIUX 線負責。
 * 這是整合分支放的佔位版本：只有泡泡角和 / 鍵。
 */
import { SEL, type InitLauncher } from '../lib/assistant/contract';

export const initLauncher: InitLauncher = (open) => {
  const root = document.querySelector<HTMLElement>(SEL.root);
  if (!root) return;
  root.hidden = false;
  root.querySelector<HTMLButtonElement>(SEL.launcher)?.addEventListener('click', () => open());
  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    if (event.key !== '/' || target?.closest('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    open();
  });
};
