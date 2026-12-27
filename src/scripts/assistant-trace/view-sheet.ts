/**
 * 手機上的第 2 層：螢幕窄，展開一步時細節整片滑出蓋住視窗，同時只開一步；
 *「回到過程」和 Esc 收起這一層，焦點回到那一列。桌機的側欄就地展開，這裡的規則都不作用。
 * 版面在 assistant-trace.css；這裡只管哪一步開著、焦點在哪、那一層從多高開始蓋。
 */

/** 手機的抽屜：這個寬度以下，第 2 層整片滑出。跟 assistant.css 的斷點一致。 */
const SHEET_QUERY = '(max-width: 40rem)';

const isSheet = (): boolean => typeof matchMedia !== 'undefined' && matchMedia(SHEET_QUERY).matches;

/** 整片滑出的那一層要蓋住視窗：量視窗的上緣寫進自訂屬性，不寫死高度。 */
function placeSheet(root: HTMLElement): void {
  const dialog = root.closest('dialog');
  const top = dialog ? dialog.getBoundingClientRect().top + dialog.clientTop : 0;
  root.style.setProperty('--at-sheet-top', `${Math.max(0, top)}px`);
}

function closeStep(details: HTMLDetailsElement | null): void {
  if (!details) return;
  details.open = false;
  details.querySelector<HTMLElement>('summary')?.focus();
}

/** 把整片滑出的行為接到時間線（list）上；root 是整張透視窗，用來放那一層的起點。 */
export function wireSheet(list: HTMLElement, root: HTMLElement): void {
  // toggle 不會往上傳，所以在捕捉階段聽
  list.addEventListener(
    'toggle',
    (event) => {
      const details = event.target;
      if (!(details instanceof HTMLDetailsElement) || !details.classList.contains('at-step')) return;
      if (!details.open || !isSheet()) return;
      for (const other of list.querySelectorAll<HTMLDetailsElement>('details.at-step[open]'))
        if (other !== details) other.open = false;
      placeSheet(root);
      details.querySelector<HTMLElement>('[data-at-back]')?.focus();
    },
    true,
  );
  list.addEventListener('click', (event) => {
    const back = (event.target as Element).closest('[data-at-back]');
    if (back) closeStep(back.closest<HTMLDetailsElement>('details.at-step'));
  });
  // Esc 只收這一層，不關整個視窗（視窗的程式看到 defaultPrevented 就不動）
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing || !isSheet()) return;
    const open = (event.target as Element).closest<HTMLDetailsElement>('details.at-step[open]');
    if (!open || !(event.target as Element).closest('.at-step__body')) return;
    event.preventDefault();
    event.stopPropagation();
    closeStep(open);
  });
  if (typeof window !== 'undefined') window.addEventListener('resize', () => placeSheet(root));
}
