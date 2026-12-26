/** 第一次用到時才依語系載入透視窗的字串。 */
import type { AssistantLocale } from '../../lib/assistant/types';
import type { Strings } from './strings';

const FILES = import.meta.glob<{ default: Strings }>('../../content/*/assistant-trace.json');

export async function loadStrings(locale: AssistantLocale): Promise<Strings> {
  const load = FILES[`../../content/${locale}/assistant-trace.json`];
  if (!load) throw new Error(`找不到透視窗的字串：${locale}`);
  return (await load()).default;
}
