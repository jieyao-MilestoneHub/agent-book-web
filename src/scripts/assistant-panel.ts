/**
 * 視窗外殼：對話、角色與模式標籤、確認按鈕、留給透視窗的容器。UIUX 線負責。
 * 這是整合分支放的佔位版本：沒有樣式，只有契約規定的掛載點，讓另外兩條線可以先測。
 */
import type { CreatePanel } from '../lib/assistant/contract';
import type { AssistantEvent, ConversationState } from '../lib/assistant/types';
import { h } from './dom';

export const createPanel: CreatePanel = async (host, deps) => {
  let state: ConversationState = deps.initialState();
  let open = false;

  const role = h('span', { 'data-assistant-role': '', 'data-role': state.role }, state.role);
  const mode = h('span', { 'data-assistant-mode': '', 'data-mode': 'offline' }, 'offline');
  const close = h('button', { type: 'button', 'data-assistant-close': '', 'aria-label': 'Close' }, '×');
  const log = h('div', {});
  const ledgerBox = h('div', { 'data-assistant-ledger': '' });
  const input = h('input', { type: 'text', 'data-assistant-input': '', 'aria-label': 'Message' });
  const send = h('button', { type: 'submit', 'data-assistant-send': '' }, 'Send');
  const form = h('form', {}, input, send);
  const panel = h(
    'section',
    { 'data-assistant-panel': '', 'data-open': 'false', hidden: true },
    role,
    mode,
    close,
    log,
    ledgerBox,
    form,
  );
  host.append(panel);
  const ledger = deps.mountLedger(ledgerBox);

  const run = async (message: string, confirm?: { id: string; approved: boolean }) => {
    if (message) log.append(h('p', { 'data-assistant-reader': '' }, message));
    const traceBox = h('div', { 'data-assistant-trace': '' });
    const answerBox = h('div', { 'data-assistant-answer': '' }, traceBox);
    log.append(answerBox);
    const trace = deps.mountTrace(traceBox);
    const onEvent = (event: AssistantEvent) => {
      trace.push(event);
      ledger.push(event);
      if (event.type === 'turn-start') {
        mode.dataset.mode = event.mode;
        mode.textContent = event.mode;
      } else if (event.type === 'role') {
        role.dataset.role = event.role;
        role.textContent = event.role;
      } else if (event.type === 'state') state = event.state;
      else if (event.type === 'answer') {
        answerBox.dataset.source = event.answer.source;
        answerBox.prepend(
          h('p', {}, event.answer.text),
          ...event.answer.papers.map((p) => h('blockquote', {}, p.text)),
        );
      } else if (event.type === 'confirm') {
        const answer = (approved: boolean) => () => {
          yes.remove();
          no.remove();
          void run('', { id: event.id, approved });
        };
        const yes = h('button', { type: 'button', 'data-assistant-confirm': 'yes' }, 'Confirm');
        const no = h('button', { type: 'button', 'data-assistant-confirm': 'no' }, 'Not now');
        yes.addEventListener('click', answer(true));
        no.addEventListener('click', answer(false));
        answerBox.append(yes, no);
      }
    };
    await deps.runTurn(
      {
        locale: deps.locale,
        message,
        state,
        doneStations: deps.doneStations(),
        ...(confirm ? { confirm } : {}),
      },
      onEvent,
    );
    trace.finish();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) return;
    input.value = '';
    void run(message);
  });

  const handle = {
    open(prefill?: string) {
      open = true;
      panel.hidden = false;
      panel.dataset.open = 'true';
      if (prefill) input.value = prefill;
      input.focus();
    },
    close() {
      open = false;
      panel.hidden = true;
      panel.dataset.open = 'false';
    },
    get isOpen() {
      return open;
    },
  };
  close.addEventListener('click', () => handle.close());
  return handle;
};
