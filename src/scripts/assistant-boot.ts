/**
 * 把三條線接起來：第一次打開時才載入視窗、透視窗和跑對話的程式。只在整合分支上修改。
 */
import {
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

let panel: Promise<PanelHandle> | null = null;

async function build(): Promise<PanelHandle> {
  const host = document.querySelector<HTMLElement>(SEL.root);
  if (!host) throw new Error('找不到智能客服的掛載點');
  const where = locale();
  const apiUrl: string | undefined = import.meta.env.PUBLIC_ASSISTANT_API || undefined;
  const [{ createPanel }, { createTraceKit }, { createRunTurn }, fixture] = await Promise.all([
    import('./assistant-panel'),
    import('./assistant-trace'),
    import('../lib/assistant/run'),
    fixtureFromUrl(),
  ]);
  const [kit, runTurn] = await Promise.all([
    createTraceKit(where),
    fixture ?? createRunTurn({ locale: where, ...(apiUrl ? { apiUrl } : {}) }),
  ]);
  return createPanel(host, { locale: where, runTurn, ...kit, initialState, doneStations });
}

/** 打開智能客服。prefill 是讀者選取的那句話。 */
export function openAssistant(prefill?: string): void {
  panel ??= build();
  void panel.then((p) => p.open(prefill));
}
