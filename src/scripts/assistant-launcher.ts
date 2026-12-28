/**
 * 三個入口：選一句話問小晴、右緣的泡泡角、/ 鍵。UIUX 線負責。
 * 每一頁都會載入這個檔案，所以只做入口；視窗本體在第一次打開時才載入。
 */
import { SEL, type InitLauncher } from '../lib/assistant/contract';

/** 這些地方的選取和按鍵不歸入口管：輸入框，以及客服自己的視窗。 */
const SKIP = `input, textarea, select, [contenteditable], ${SEL.root}`;
const MIN = 2;
const MAX = 200;
const DEBOUNCE_MS = 200;

export const initLauncher: InitLauncher = (open) => {
  const root = document.querySelector<HTMLElement>(SEL.root);
  if (!root) return;
  root.hidden = false;

  // 一、泡泡角
  root.querySelector<HTMLButtonElement>(SEL.launcher)?.addEventListener('click', () => open());

  // 站頁的引導列黏在畫面底部（高度在 --guide-h）；捲到頁尾時它會跟著內容往上，
  // 把它實際佔到的高度寫進 --aq-lift，泡泡角和側欄才不會壓到它
  const guide = document.querySelector<HTMLElement>('[data-guide]');
  if (guide) {
    const lift = () => {
      const top = guide.getBoundingClientRect().top;
      root.style.setProperty('--aq-lift', `${top > innerHeight / 2 ? Math.max(0, innerHeight - top) : 0}px`);
    };
    addEventListener('scroll', lift, { passive: true });
    addEventListener('resize', lift);
    new ResizeObserver(lift).observe(guide);
  }

  // 二、/ 鍵
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.defaultPrevented || (event.target as Element | null)?.closest?.(SKIP)) return;
    event.preventDefault();
    open();
  });

  // 三、選一句話：選取範圍下方冒出「拿這句問小晴」
  const ask = root.querySelector<HTMLButtonElement>(SEL.askSelection);
  if (!ask) return;
  let picked = '';
  let timer = 0;
  const hide = () => {
    picked = '';
    ask.hidden = true;
  };
  const inside = (node: Node | null) =>
    !node || !!(node instanceof Element ? node : node.parentElement)?.closest(SKIP);

  const check = () => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return hide();
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    const length = [...text].length;
    if (length < MIN || length > MAX) return hide();
    if (inside(selection.anchorNode) || inside(selection.focusNode)) return hide();
    if (document.activeElement?.closest(SKIP)) return hide();
    const box = selection.getRangeAt(0).getBoundingClientRect();
    if (!box.width && !box.height) return hide();

    picked = text;
    ask.hidden = false;
    // 位置用 CSSOM 寫（CSP 不擋）。按鈕在選取範圍下方，手機的複製選單在上方，兩個不相撞
    const gap = parseFloat(getComputedStyle(ask).marginTop) || 0;
    const width = document.documentElement.clientWidth;
    const x = Math.max(gap, Math.min(box.left, width - ask.offsetWidth - gap));
    const floor = innerHeight - (guide?.offsetHeight ?? 0);
    const below = box.bottom + gap + ask.offsetHeight <= floor;
    // 下方放不下（選到畫面最底、或會被引導列蓋住）才改放上方
    const y = below ? box.bottom : box.top - ask.offsetHeight - 2 * gap;
    ask.style.setProperty('--ask-x', `${x + scrollX}px`);
    ask.style.setProperty('--ask-y', `${y + scrollY}px`);
  };

  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = window.setTimeout(check, DEBOUNCE_MS);
  });
  // 按下按鈕時不要先把選取清掉
  ask.addEventListener('mousedown', (event) => event.preventDefault());
  ask.addEventListener('click', () => {
    const text = picked;
    hide();
    if (text) open(text);
  });
};
