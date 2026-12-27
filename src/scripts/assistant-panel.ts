/**
 * 客服視窗：對話、角色與模式標籤、確認、留給透視窗的容器。UIUX 線負責。
 *
 * 電腦上是右側的側欄（不是模態，頁面照常可以操作；夠寬時頁面讓出位置），手機上是底部抽屜（模態）。
 * 第一句話送出之後，開場的建議問題收成標題列下面的一行「可以問什麼」，對話從視窗上方開始。
 * 事件只有一條處理路徑 apply()：現場收到的和換頁後從 sessionStorage 還原的，畫出來是同一套。
 */
import { SEL, type CreatePanel, type TraceView } from '../lib/assistant/contract';
import { DEMO_ORDER, MEMBER } from '../lib/assistant/state';
import type { AssistantEvent, ConversationState, Role } from '../lib/assistant/types';
import { modeLine, type ModeNow } from './assistant-ui/mode';
import { answerNodes, confirmBox, icon, sourceNote, type RenderContext } from './assistant-ui/render';
import { replay } from './assistant-ui/restore';
import { loadSaved, save, type SavedTurn } from './assistant-ui/store';
import { fill, loadStations, loadStrings } from './assistant-ui/strings';
import { $, h } from './dom';

/** 跟 assistant.css 的斷點一致：這個寬度以下是底部抽屜。 */
const SHEET = '(max-width: 40rem)';
/** 一句話最多幾個字：輸入框擋一次，送出前再截一次（選字帶入和程式設值不經過輸入框的限制）。 */
const MAX_MESSAGE_CHARS = 500;

interface TurnView {
  record: SavedTurn;
  /** 這一輪：讀者的話、（換角色的批註）、回答。 */
  turn: HTMLElement;
  article: HTMLElement;
  body: HTMLElement;
  trace: TraceView;
  wait: HTMLElement | null;
}

export const createPanel: CreatePanel = async (host, deps) => {
  const [s, stations] = await Promise.all([loadStrings(deps.locale), loadStations(deps.locale)]);
  const ctx: RenderContext = { locale: deps.locale, s, stations };
  const saved = loadSaved(deps.initialState());

  let state: ConversationState = saved?.state ?? deps.initialState();
  const turns: SavedTurn[] = saved?.turns ?? [];
  /** 一輪進行中：結束前不能再送。 */
  let busy = false;
  /** 正在等讀者按確認的那一筆。 */
  let awaiting: string | null = null;
  /** 打開視窗之前焦點在哪裡，關閉時還回去。 */
  let opener: Element | null = null;
  const mode: ModeNow = { mode: null };

  // ---- 骨架 ----
  const roleEl = h('p', { class: 'aq-role', 'data-assistant-role': '' });
  // 還不知道有沒有接模型時不顯示；第一輪開始才寫
  const modeEl = h('p', { class: 'aq-mode', 'data-assistant-mode': '', hidden: true });
  const closeBtn = h(
    'button',
    { type: 'button', class: 'aq-close', 'data-assistant-close': '', 'aria-label': s.close },
    icon('close'),
  );
  /** 一組建議問題：小標加清單，一題一列，整列可點。 */
  const picks = (label: string, items: string[]) => [
    h('h3', { class: 'aq-menu__label' }, label),
    h(
      'ul',
      { class: 'aq-list' },
      items.map((text) =>
        h('li', {}, h('button', { type: 'button', class: 'aq-pick', 'data-assistant-suggestion': '' }, text)),
      ),
    ),
  ];
  const menu = h(
    'details',
    { class: 'aq-menu', open: true },
    h('summary', { class: 'aq-fold' }, s.menu),
    h(
      'div',
      { class: 'aq-menu__body' },
      h('p', { class: 'aq-identity' }, fill(s.identity, { member: MEMBER, order: DEMO_ORDER })),
      ...picks(s.suggestShop, s.suggestions.shop),
      ...picks(s.suggestGuide, s.suggestions.guide),
    ),
  );
  const log = h(
    'div',
    { class: 'aq-log', role: 'log', 'aria-label': s.log, tabindex: 0 },
    h(
      'div',
      { class: 'aq-intro' },
      h('p', { class: 'bubble bubble--out' }, s.greeting),
      sourceNote('fixed', s.greetingSource),
      menu,
    ),
  );
  const ledgerBox = h('div', { class: 'aq-ledger', 'data-assistant-ledger': '' });
  // 資料說明：一行摘要，其餘可以展開；第一次送出前是展開的
  const notice = h(
    'details',
    { class: 'aq-notice', id: 'aq-notice', open: true },
    h('summary', { class: 'aq-fold' }, deps.sendsOut ? s.noticeLine : s.noticeLocalLine),
    h('p', {}, deps.sendsOut ? s.noticeMore : s.noticeLocalMore),
  );
  const pendingHint = h('p', { class: 'aq-hint', hidden: true }, s.confirm.pending);
  const input = h('textarea', {
    class: 'aq-input',
    'data-assistant-input': '',
    rows: 1,
    maxlength: MAX_MESSAGE_CHARS,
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
      // 視窗的名稱給螢幕閱讀器；畫面上的標題就是現在回答的角色
      h('h2', { class: 'visually-hidden', id: 'aq-title' }, s.title),
      h('div', { class: 'aq-head__main' }, roleEl, modeEl),
      closeBtn,
    ),
    log,
    // 花費列和輸入區是同一塊，中間沒有空隙
    h('div', { class: 'aq-foot' }, ledgerBox, form),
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
    modeEl.hidden = false;
    modeEl.dataset.mode = mode.mode;
    modeEl.textContent = modeLine(s, mode);
  };

  /** 送出鈕、建議問題、說明文字跟著現在的狀態走。 */
  const sync = () => {
    const locked = busy || awaiting !== null;
    send.disabled = locked;
    // 等確認的時候，畫面上唯一的實心按鈕是「確認」
    send.classList.toggle('btn--quiet', awaiting !== null);
    for (const pick of dialog.querySelectorAll<HTMLButtonElement>(SEL.suggestion)) pick.disabled = locked;
    pendingHint.hidden = awaiting === null;
    notice.hidden = awaiting !== null;
  };

  /** 開場區收起來：建議問題移到標題列下面，收成一行；資料說明收成一行。只在第一句話送出時做一次。 */
  const settle = () => {
    menu.open = false;
    if (menu.parentElement === dialog) return;
    log.before(menu);
    notice.open = false;
  };

  /** 把這一輪捲到對話區的最上面：從讀者那句話開始看。最後一輪撐滿對話區（assistant.css），所以捲得到。 */
  const follow = (view: TurnView) => {
    log.scrollTop = view.turn.offsetTop - parseFloat(getComputedStyle(log).paddingTop);
  };

  /** 輸入框一行起跳，打字才長高；上限在 assistant.css 的 max-height。 */
  const grow = () => {
    if (!dialog.open) return;
    input.style.setProperty('height', 'auto');
    input.style.setProperty('height', `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`);
  };

  // ---- 一輪 ----
  const mount = (record: SavedTurn): TurnView => {
    const reader = h('p', { class: 'bubble bubble--in', 'data-assistant-reader': '' }, record.ask);
    const body = h('div', { class: 'aq-answer__body' });
    // 透視窗的內容一直在變，不要每一步都朗讀；回答本身在 body 裡，照常朗讀
    const traceBox = h('div', { 'data-assistant-trace': '', 'aria-live': 'off' });
    const article = h('article', { class: 'aq-answer', 'data-assistant-answer': '' }, body, traceBox);
    const turn = h('section', { class: 'aq-turn' }, reader, article);
    log.append(turn);
    // 退回的原因只算一輪。在這裡清掉，不在 turn-start 清：後端一開始就不接的時候，
    // fallback 比瀏覽器接手後發的 turn-start 早到，在那裡清會把剛收到的原因蓋掉
    mode.reason = undefined;
    return { record, turn, article, body, trace: deps.mountTrace(traceBox), wait: null };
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
        Object.assign(mode, { mode: event.mode, model: event.model });
        showMode();
        // 後端把這一句當成新對話的第一句：由介面用固定文字說明，不讓模型自己解釋
        if (event.restarted === true)
          view.turn.prepend(h('p', { class: 'aq-note aq-restarted' }, s.restarted));
        break;
      case 'fallback':
        Object.assign(mode, { mode: 'offline', model: undefined, reason: event.reason });
        showMode();
        break;
      case 'role':
        showRole(event.role);
        // 角色只在換人的這一則回答上方再寫一次
        view.article.before(h('p', { class: 'aq-rolechange' }, icon(event.role), s.roleChange[event.role]));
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
    const message = text.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!message || busy || awaiting !== null) return false;
    const record: SavedTurn = { ask: message, events: [], decisions: {} };
    turns.push(record);
    settle();
    last = mount(record);
    void drive(last, message);
    return true;
  };

  // ---- 還原換頁前的對話 ----
  const views = replay(turns, mount, (view, event) => apply(view, event, false));
  let last: TurnView | null = views?.[views.length - 1] ?? null;
  if (!views) {
    // 有一輪畫不出來：replay 已經把畫面收掉，這裡把狀態也回到開場，存檔一起換掉
    turns.length = 0;
    state = deps.initialState();
    awaiting = null;
    Object.assign(mode, { mode: null, model: undefined, reason: undefined });
    modeEl.hidden = true;
    save(state, turns);
  } else if (saved) {
    state = saved.state;
    ledger.restore(turns.flatMap((t) => t.events));
  }
  showRole(state.role);
  if (turns.length) settle();
  sync();

  // ---- 開關 ----
  const sheet = matchMedia(SHEET);
  const show = () => {
    if (sheet.matches) dialog.showModal();
    else dialog.show();
    dialog.dataset.open = 'true';
    // 夠寬的時候，assistant.css 靠這個屬性讓頁面讓出側欄的位置
    document.documentElement.toggleAttribute('data-aq-open', true);
    if (launcher) launcher.hidden = true;
  };
  /** 關掉之後的收尾，跟 show() 對稱。讀者按關閉時馬上做；瀏覽器自己關的（Esc）等 close 事件，做過就不再做。 */
  const hide = () => {
    // 換成另一種版面（側欄、抽屜）時會先關再開，那不算讀者關掉
    if (dialog.open || dialog.dataset.open !== 'true') return;
    dialog.dataset.open = 'false';
    document.documentElement.toggleAttribute('data-aq-open', false);
    if (launcher) launcher.hidden = false;
    const back =
      opener instanceof HTMLElement && opener !== document.body && opener.checkVisibility()
        ? opener
        : launcher;
    opener = null;
    back?.focus();
  };
  const handle = {
    open(prefill?: string) {
      if (!dialog.open) {
        opener = document.activeElement;
        show();
        if (last) follow(last);
      }
      if (prefill) input.value = prefill.slice(0, MAX_MESSAGE_CHARS);
      grow();
      input.focus();
    },
    close() {
      if (dialog.open) dialog.close();
      // close 事件晚一拍才到：現在就收尾，不留一格「視窗不見了、頁面還是窄的」
      hide();
    },
    get isOpen() {
      return dialog.open;
    },
  };
  dialog.addEventListener('close', hide);
  sheet.addEventListener('change', () => {
    if (!dialog.open) return;
    dialog.close();
    show();
  });
  closeBtn.addEventListener('click', () => handle.close());
  // 抽屜上方變暗的那一塊也關得掉
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && sheet.matches && event.clientY < dialog.getBoundingClientRect().top)
      handle.close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !dialog.open || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    handle.close();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!ask(input.value)) return;
    input.value = '';
    grow();
  });
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (event) => {
    // 選字輸入（注音、拼音）按 Enter 是選字，不是送出
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
  });
  dialog.addEventListener('click', (event) => {
    const pick = (event.target as HTMLElement).closest<HTMLButtonElement>(SEL.suggestion);
    if (pick && ask(pick.textContent ?? '')) input.focus();
  });

  return handle;
};
