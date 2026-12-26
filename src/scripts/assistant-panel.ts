/**
 * 客服視窗：對話、角色與模式標籤、確認、留給透視窗的容器。UIUX 線負責。
 *
 * 電腦上是右側的側欄（不是模態，頁面照常可以操作），手機上是底部抽屜（模態）。
 * 事件只有一條處理路徑 apply()：現場收到的和換頁後從 sessionStorage 還原的，畫出來是同一套。
 */
import { SEL, type CreatePanel, type TraceView } from '../lib/assistant/contract';
import { DEMO_ORDER, MEMBER } from '../lib/assistant/state';
import type { AssistantEvent, ConversationState, FallbackReason, Mode, Role } from '../lib/assistant/types';
import { answerNodes, confirmBox, icon, metaLine, type RenderContext } from './assistant-ui/render';
import { loadSaved, save, type SavedTurn } from './assistant-ui/store';
import { fill, loadStations, loadStrings } from './assistant-ui/strings';
import { $, h } from './dom';

/** 跟 assistant.css 的斷點一致：這個寬度以下是底部抽屜。 */
const SHEET = '(max-width: 40rem)';
const MAX_LENGTH = 500;

interface TurnView {
  record: SavedTurn;
  reader: HTMLElement;
  article: HTMLElement;
  body: HTMLElement;
  trace: TraceView;
  wait: HTMLElement | null;
}

export const createPanel: CreatePanel = async (host, deps) => {
  const [s, stations] = await Promise.all([loadStrings(deps.locale), loadStations(deps.locale)]);
  const ctx: RenderContext = { locale: deps.locale, s, stations };
  const saved = loadSaved();

  let state: ConversationState = saved?.state ?? deps.initialState();
  const turns: SavedTurn[] = saved?.turns ?? [];
  /** 一輪進行中：結束前不能再送。 */
  let busy = false;
  /** 正在等讀者按確認的那一筆。 */
  let awaiting: string | null = null;
  /** 打開視窗之前焦點在哪裡，關閉時還回去。 */
  let opener: Element | null = null;
  const mode: { mode: Mode | null; model?: string | undefined; reason?: FallbackReason | undefined } = {
    mode: null,
  };

  // ---- 骨架 ----
  const roleEl = h('p', { class: 'aq-role', 'data-assistant-role': '' });
  const modeEl = h('p', { class: 'aq-mode', 'data-assistant-mode': '' }, s.mode.idle);
  const closeBtn = h(
    'button',
    { type: 'button', class: 'aq-close', 'data-assistant-close': '', 'aria-label': s.close },
    icon('close'),
  );
  const suggest = (label: string, items: string[]) => [
    h('p', { class: 'aq-suggest__label' }, label),
    h(
      'div',
      { class: 'aq-suggest' },
      items.map((text) =>
        h('button', { type: 'button', class: 'aq-chip', 'data-assistant-suggestion': '' }, text),
      ),
    ),
  ];
  const log = h(
    'div',
    { class: 'aq-log', role: 'log', 'aria-label': s.log, tabindex: 0 },
    h(
      'div',
      { class: 'aq-intro' },
      metaLine(ctx, 'shop', h('span', { class: 'aq-source', 'data-source': 'fixed' }, s.greetingSource)),
      h('p', { class: 'bubble bubble--out' }, s.greeting),
      h('p', { class: 'aq-identity' }, fill(s.identity, { member: MEMBER, order: DEMO_ORDER })),
      ...suggest(s.suggestShop, s.suggestions.shop),
      ...suggest(s.suggestGuide, s.suggestions.guide),
    ),
  );
  const ledgerBox = h('div', { class: 'aq-ledger', 'data-assistant-ledger': '' });
  const notice = h('p', { class: 'aq-notice', id: 'aq-notice' }, s.notice);
  const pendingHint = h('p', { class: 'aq-notice', hidden: true }, s.confirm.pending);
  const input = h('textarea', {
    class: 'aq-input',
    'data-assistant-input': '',
    rows: 2,
    maxlength: MAX_LENGTH,
    'aria-label': s.inputLabel,
    'aria-describedby': 'aq-notice',
    placeholder: s.placeholder,
    enterkeyhint: 'send',
  });
  const send = h('button', { type: 'submit', class: 'btn btn--small', 'data-assistant-send': '' }, s.send);
  const form = h(
    'form',
    { class: 'aq-form' },
    notice,
    pendingHint,
    h('div', { class: 'aq-form__row' }, input, send),
  );
  const dialog = h(
    'dialog',
    { class: 'aq-panel', 'data-assistant-panel': '', 'data-open': 'false', 'aria-labelledby': 'aq-title' },
    h(
      'header',
      { class: 'aq-head' },
      h(
        'div',
        { class: 'aq-head__main' },
        h('h2', { class: 'aq-title', id: 'aq-title' }, s.title),
        roleEl,
        modeEl,
      ),
      closeBtn,
    ),
    log,
    ledgerBox,
    form,
  );
  host.append(dialog);
  const ledger = deps.mountLedger(ledgerBox);
  const launcher = $<HTMLButtonElement>(SEL.launcher, host);

  // ---- 標題列 ----
  const showRole = (role: Role) => {
    roleEl.dataset.role = role;
    roleEl.replaceChildren(icon(role), s.roles[role]);
  };
  const showMode = () => {
    if (!mode.mode) return;
    modeEl.dataset.mode = mode.mode;
    modeEl.textContent =
      mode.mode === 'live'
        ? mode.model
          ? fill(s.mode.live, { model: mode.model })
          : s.mode.liveNoModel
        : mode.reason
          ? fill(s.mode.offlineBecause, { reason: s.fallback[mode.reason] })
          : s.mode.offline;
  };

  /** 送出鈕、建議問題、說明文字跟著現在的狀態走。 */
  const sync = () => {
    const locked = busy || awaiting !== null;
    send.disabled = locked;
    for (const chip of log.querySelectorAll<HTMLButtonElement>(SEL.suggestion)) chip.disabled = locked;
    pendingHint.hidden = awaiting === null;
    notice.hidden = turns.length > 0;
    if (notice.hidden) input.removeAttribute('aria-describedby');
  };

  /** 把這一輪捲到看得見：從讀者那句話開始看。 */
  const follow = (view: TurnView) => {
    log.scrollTop = Math.min(view.reader.offsetTop, log.scrollHeight - log.clientHeight);
  };

  // ---- 一輪 ----
  const mount = (record: SavedTurn): TurnView => {
    const reader = h('p', { class: 'bubble bubble--in', 'data-assistant-reader': '' }, record.ask);
    const body = h('div', { class: 'aq-answer__body' });
    // 透視窗的內容一直在變，不要每一步都朗讀；回答本身在 body 裡，照常朗讀
    const traceBox = h('div', { 'data-assistant-trace': '', 'aria-live': 'off' });
    const article = h('article', { class: 'aq-answer', 'data-assistant-answer': '' }, body, traceBox);
    log.append(reader, article);
    return { record, reader, article, body, trace: deps.mountTrace(traceBox), wait: null };
  };

  const setWaiting = (view: TurnView, on: boolean) => {
    view.wait?.remove();
    view.wait = on ? h('p', { class: 'bubble bubble--out bubble--wait' }, s.waiting) : null;
    if (view.wait) view.body.append(view.wait);
    view.article.setAttribute('aria-busy', String(on));
  };

  const apply = (view: TurnView, event: AssistantEvent, live: boolean) => {
    view.trace.push(event);
    if (live) ledger.push(event);
    switch (event.type) {
      case 'turn-start':
        Object.assign(mode, { mode: event.mode, model: event.model, reason: undefined });
        showMode();
        break;
      case 'fallback':
        Object.assign(mode, { mode: 'offline', model: undefined, reason: event.reason });
        showMode();
        break;
      case 'role':
        showRole(event.role);
        view.article.before(h('p', { class: 'aq-rolechange' }, s.roleChange[event.role]));
        break;
      case 'state':
        state = event.state;
        break;
      case 'answer':
        view.article.dataset.source = event.answer.source;
        view.article.dataset.role = event.answer.role;
        view.wait?.remove();
        view.body.append(...answerNodes(ctx, event.answer));
        break;
      case 'confirm': {
        const id = event.id;
        const box = confirmBox(ctx, event.calls, view.record.decisions[id]);
        view.wait?.remove();
        view.body.append(box.el);
        if (!box.yes || !box.no) break;
        awaiting = id;
        const answer = (approved: boolean) => () => {
          if (busy) return;
          view.record.decisions[id] = approved;
          awaiting = null;
          box.decide(approved);
          input.focus();
          void drive(view, '', { id, approved });
        };
        box.yes.addEventListener('click', answer(true));
        box.no.addEventListener('click', answer(false));
        break;
      }
      default:
        break;
    }
  };

  /** 呼叫一次 runTurn：新的一句話，或回覆上一次的確認（同一則回答、同一個透視窗）。 */
  const drive = async (view: TurnView, message: string, confirm?: { id: string; approved: boolean }) => {
    busy = true;
    sync();
    setWaiting(view, true);
    follow(view);
    try {
      await deps.runTurn(
        {
          locale: deps.locale,
          message,
          state,
          doneStations: deps.doneStations(),
          ...(confirm ? { confirm } : {}),
        },
        (event) => {
          view.record.events.push(event);
          apply(view, event, true);
          follow(view);
        },
      );
    } finally {
      view.trace.finish();
      setWaiting(view, false);
      busy = false;
      sync();
      save(state, turns);
      follow(view);
    }
  };

  const ask = (text: string) => {
    const message = text.trim().slice(0, MAX_LENGTH);
    if (!message || busy || awaiting !== null) return false;
    const record: SavedTurn = { ask: message, events: [], decisions: {} };
    turns.push(record);
    void drive(mount(record), message);
    return true;
  };

  // ---- 還原換頁前的對話 ----
  showRole(state.role);
  for (const record of turns) {
    const view = mount(record);
    for (const event of record.events) apply(view, event, false);
    view.trace.finish();
    view.article.setAttribute('aria-busy', 'false');
  }
  if (saved) {
    state = saved.state;
    showRole(state.role);
    ledger.restore(turns.flatMap((t) => t.events));
  }
  sync();

  // ---- 開關 ----
  const sheet = matchMedia(SHEET);
  const show = () => {
    if (sheet.matches) dialog.showModal();
    else dialog.show();
    dialog.dataset.open = 'true';
    if (launcher) launcher.hidden = true;
  };
  const handle = {
    open(prefill?: string) {
      if (!dialog.open) {
        opener = document.activeElement;
        show();
        log.scrollTop = log.scrollHeight;
      }
      if (prefill) input.value = prefill.slice(0, MAX_LENGTH);
      input.focus();
    },
    close() {
      if (dialog.open) dialog.close();
    },
    get isOpen() {
      return dialog.open;
    },
  };
  dialog.addEventListener('close', () => {
    // 換成另一種版面（側欄、抽屜）時會先關再開，那不算讀者關掉
    if (dialog.open) return;
    dialog.dataset.open = 'false';
    if (launcher) launcher.hidden = false;
    const back =
      opener instanceof HTMLElement && opener !== document.body && opener.checkVisibility()
        ? opener
        : launcher;
    opener = null;
    back?.focus();
  });
  sheet.addEventListener('change', () => {
    if (!dialog.open) return;
    dialog.close();
    show();
  });
  closeBtn.addEventListener('click', () => handle.close());
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !dialog.open || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    handle.close();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (ask(input.value)) input.value = '';
  });
  input.addEventListener('keydown', (event) => {
    // 選字輸入（注音、拼音）按 Enter 是選字，不是送出
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
  });
  log.addEventListener('click', (event) => {
    const chip = (event.target as HTMLElement).closest<HTMLButtonElement>(SEL.suggestion);
    if (chip && ask(chip.textContent ?? '')) input.focus();
  });

  return handle;
};
