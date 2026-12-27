/**
 * 把三條線接起來：第一次打開時才載入視窗、透視窗和跑對話的程式。只在整合分支上修改。
 */
import {
  E2E_API_PARAM,
  FIXTURE_DELAY_PARAM,
  FIXTURE_PARAM,
  SEL,
  type PanelHandle,
  type RunTurn,
} from '../lib/assistant/contract';
import { initialState } from '../lib/assistant/state';
import type { AssistantLocale } from '../lib/assistant/types';
import { isDone, load } from '../lib/progress';

const LOCALE_OF: Record<string, AssistantLocale> = { 'zh-Hant': 'zh-hant', 'zh-Hans': 'zh-hans', en: 'en' };
const locale = (): AssistantLocale => LOCALE_OF[document.documentElement.lang] ?? 'zh-hant';

const doneStations = (): number[] => {
  const progress = load();
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => isDone(progress, n));
};

/** e2e 建置才有：網址指定範例串流時，用它取代真的對話。正式建置會把這一段整個拿掉。 */
async function fixtureFromUrl(): Promise<RunTurn | null> {
  if (import.meta.env.PUBLIC_ASSISTANT_E2E !== '1') return null;
  const params = new URLSearchParams(location.search);
  const name = params.get(FIXTURE_PARAM);
  if (!name) return null;
  const { fixtureRunTurn, isFixtureName } = await import('../lib/assistant/fixture-run');
  return isFixtureName(name) ? fixtureRunTurn(name, Number(params.get(FIXTURE_DELAY_PARAM)) || 0) : null;
}

/** e2e 建置才有：網址指定同源的後端路徑。正式建置只看建置時的 PUBLIC_ASSISTANT_API。 */
function apiFromUrl(): string | undefined {
  if (import.meta.env.PUBLIC_ASSISTANT_E2E !== '1') return undefined;
  const path = new URLSearchParams(location.search).get(E2E_API_PARAM);
  return path && /^\/[\w-][\w/-]*$/.test(path) ? path : undefined;
}

/**
 * 跑對話的程式（書的十個工具、狀態機、知識內容）比視窗本身還大，等讀者送出第一句才載入，
 * 打開視窗時只載入視窗和過程。載不進來時照契約發 fallback，不丟例外；下一句會再試一次。
 */
function lazyRunTurn(where: AssistantLocale, apiUrl: string | undefined): RunTurn {
  let ready: Promise<RunTurn> | null = null;
  return async (input, onEvent, options) => {
    ready ??= import('../lib/assistant/run').then(({ createRunTurn }) =>
      createRunTurn({ locale: where, ...(apiUrl ? { apiUrl } : {}) }),
    );
    let run: RunTurn;
    try {
      run = await ready;
    } catch {
      ready = null;
      onEvent({ type: 'fallback', reason: 'error' });
      return;
    }
    await run(input, onEvent, options);
  };
}

let panel: Promise<PanelHandle> | null = null;

async function build(): Promise<PanelHandle> {
  const host = document.querySelector<HTMLElement>(SEL.root);
  if (!host) throw new Error('找不到智能客服的掛載點');
  const where = locale();
  const apiUrl: string | undefined = apiFromUrl() ?? (import.meta.env.PUBLIC_ASSISTANT_API || undefined);
  const [{ createPanel }, { createTraceKit }, fixture] = await Promise.all([
    import('./assistant-panel'),
    import('./assistant-trace'),
    fixtureFromUrl(),
  ]);
  const kit = await createTraceKit(where);
  const runTurn = fixture ?? lazyRunTurn(where, apiUrl);
  return createPanel(host, {
    locale: where,
    runTurn,
    ...kit,
    initialState,
    doneStations,
    // 範例串流演的是接了模型的情況，說明也照那個情況顯示
    sendsOut: Boolean(apiUrl || fixture),
  });
}

/** 打開智能客服。prefill 是讀者選取的那句話。 */
export function openAssistant(prefill?: string): void {
  panel ??= build();
  const attempt = panel;
  void attempt.then(
    (p) => p.open(prefill),
    // 視窗的程式沒載進來（斷線、網站剛好在更新）：不留著失敗的結果，讀者再按一次入口會重新下載
    () => {
      if (panel === attempt) panel = null;
    },
  );
}
