/**
 * 「記錄」這一步：把讀者問的問題（去掉個資的問法）記進常見問答的候選清單，並在過程裡照實列出記了什麼。
 *
 * 只在入口檢查真的跑過的那一次請求裡記（docs/assistant-security.md 的 R16）：
 * 問法和角色必須是這一次請求裡模型剛判斷出來的，不能取自瀏覽器送來的狀態，
 * 不然偽造一份「等確認」的狀態就能把任意文字寫進清單。呼叫的人（pipeline.ts）負責守這一條。
 */
import type { Trace } from '../../src/lib/assistant/turn-trace';
import type { Kb } from '../../src/lib/assistant/kb';
import type { AssistantLocale, Route } from '../../src/lib/assistant/types';
import { maskPii } from './faq';
import type { Ledger } from './ledger';

/** 入口檢查對這一句的判斷。 */
export interface Asked {
  /** 該由誰回答；none 是跟店裡和這本書都無關。 */
  route: Route;
  /** 入口的模型改寫過、不帶個資的問法；模型沒寫就是空字串。 */
  question: string;
  /** 被入口檢查擋下的不記。 */
  blocked: boolean;
}

/** 發出記錄步驟。跟店裡或這本書有關、沒被擋下、模型有寫問法，才真的寫進清單。 */
export async function logQuestion(
  { trace, ledger, rules }: { trace: Trace; ledger: Ledger; rules: Kb['rules'] },
  asked: Asked & { locale: AssistantLocale },
): Promise<void> {
  const { route, blocked, locale } = asked;
  const question = route === 'none' || blocked ? '' : maskPii(asked.question);
  await trace.step({ kind: 'log', actor: 'program' }, async () => {
    if (question && route !== 'none') await ledger.record({ question, role: route, locale });
    return {
      status: 'ok',
      sections: [
        { key: 'rule', text: blocked ? rules.logBlocked : route === 'none' ? rules.logNone : rules.logYes },
      ],
      data: question ? { recorded: true, question } : { recorded: false },
    };
  });
}
