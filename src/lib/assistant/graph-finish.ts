/**
 * 狀態機後段：出口檢查、轉真人時寫交接摘要，最後把這一輪的回答組出來。
 * 移植自書的 ch_06/code/xiaoqing.py：exit 和 handoff 節點（書 6.5、6.6）。
 *
 * 沒接模型時不替小晴編話：書裡登記過、文件也對得上的問題放實測的原話，其餘只放文件原文和工具回傳。
 */
import { handoffSummary, handoffText, oursOf, parseJson, SITE, stripLinks } from './guards';
import { withoutBlocked } from './history';
import { estimateTokens } from './pricing';
import { sec, SHOP_PY, XQ_PY, type LiveConfig, type Turn } from './turn';
import type { Answer, Paper } from './types';

/** 出口的第一關：回答裡不是本店的連結拿掉。導覽這個角色一個連結都不留。 */
async function checkLinks(t: Turn): Promise<void> {
  const draft = t.finalText;
  await t.trace.step({ kind: 'exit-links', actor: 'program' }, () => {
    const [text, removed] = stripLinks(draft, t.role === 'guide' ? () => false : oursOf([SITE]));
    t.finalText = text;
    return {
      status: 'ok',
      source: { file: SHOP_PY, symbol: 'strip_links' },
      sections: [
        t.rule(t.role === 'guide' ? 'exitLinksGuide' : 'exitLinks'),
        ...(removed.length ? [sec('input', draft), sec('output', text)] : []),
      ],
      data: { removed },
    };
  });
}

/** 出口的第二關：回答裡有沒有文件沒寫的承諾。有就不送出，改成轉真人。 */
async function checkPromise(t: Turn, live: LiveConfig): Promise<void> {
  await t.trace.step({ kind: 'exit-promise', actor: 'model' }, async () => {
    const facts =
      t.s.msgs
        .filter((m) => m.role === 'tool')
        .map((m) => m.content)
        .join('\n') || '（無）';
    const body = `【文件】\n${live.allDocs}\n\n【系統在這段對話裡提供的事實】\n${facts}\n\n【準備送出的回答】\n${t.finalText}`;
    const resp = await t.invoke({
      kind: 'exit',
      system: live.exit,
      messages: [{ role: 'user', content: body }],
    });
    const v = parseJson(resp.text);
    const toHuman = v['判斷'] === '轉真人';
    const reason = typeof v['理由'] === 'string' ? v['理由'] : '';
    if (toHuman) {
      t.finalText = handoffText(t.by);
      t.fixed = true;
      if (!t.handoff) t.handoff = `回答裡有文件沒寫的承諾：${reason}`;
    }
    return {
      status: 'ok',
      ...t.billed(resp, 'exit'),
      source: { file: XQ_PY, symbol: 'EXIT_PROMPT' },
      sections: [
        sec('system', live.exit, { tokens: estimateTokens(live.exit), ...t.zh }),
        sec('input', body, { tokens: estimateTokens(body), ...t.zh }),
        sec('output', resp.text),
      ],
      data: { verdict: toHuman ? 'handoff' : 'pass', reason },
    };
  });
}

/** 出口檢查。模型寫了回答才有東西可以檢查：沒接模型、被擋下、已經換成寫死的句子時都不跑。 */
export async function exitChecks(t: Turn): Promise<void> {
  const { live } = t;
  if (t.offline || !live || t.fixed || t.blocked) return;
  t.alive();
  await checkLinks(t);
  // 承諾檢查只在小晴這個角色跑；已經轉給真人的回答也一樣要過（書 6.5、6.6）
  if (t.role === 'shop' && t.canCall()) await checkPromise(t, live);
}

/** 轉真人：寫交接摘要。只在這段對話第一次轉的時候寫。 */
export async function writeHandoff(t: Turn): Promise<void> {
  if (!t.handoff || t.handedAtStart) return;
  const { live } = t;
  const ask = !t.offline && !!live && t.canCall();
  await t.trace.step({ kind: 'handoff', actor: ask ? 'model' : 'program' }, async () => {
    // 被入口擋下的那幾句不給模型看（R6），交接摘要也一樣
    const said = withoutBlocked(t.messages)
      .filter((m) => m.from === 'reader')
      .map((m) => m.text)
      .join('\n');
    const resp =
      ask && live
        ? await t.invoke({ kind: 'wants', system: live.wants, messages: [{ role: 'user', content: said }] })
        : undefined;
    const summary = handoffSummary({
      reason: t.handoff,
      calls: t.s.calls,
      created: t.s.created,
      wants: resp?.text.trim() ?? '',
      by: t.by,
    });
    return {
      status: 'ok',
      ...(resp ? t.billed(resp, 'wants') : {}),
      source: { file: SHOP_PY, symbol: 'handoff_summary' },
      sections: [
        t.rule(resp ? 'handoff' : 'handoffNoModel'),
        ...(resp && live
          ? [
              sec('system', live.wants, { tokens: estimateTokens(live.wants), ...t.zh }),
              sec('input', said, { tokens: estimateTokens(said) }),
              sec('output', resp.text),
            ]
          : []),
        sec('summary', JSON.stringify(summary, null, 1), t.zh),
      ],
      data: { reason: t.handoff, replyBy: t.by, summary },
    };
  });
  // 沒接模型時沒有小晴寫的回答：轉真人就放書裡寫死的那一句
  if (t.offline && !t.fixed) {
    t.finalText = handoffText(t.by);
    t.fixed = true;
  }
}

/** 沒接模型時的回答：不替小晴編話，只放書裡實測的原話、文件原文和工具回傳。 */
function offlineAnswer(t: Turn): Answer {
  const { role, s } = t;
  const names = s.passages.map((p) => p.name);
  // 書裡登記過、文件也對得上的問題，放實測的原話；只認這段對話的第一句
  const hit =
    role === 'shop' && !t.state.messages.length && !s.papers.length
      ? t.knowledge.kb.recorded.find((r) => r.ask === t.message && r.needs.every((n) => names.includes(n)))
      : undefined;
  // 跟店裡和這本書都無關：不放文件，也不替小晴編一句「不知道」
  const docs: Paper[] = (s.route === 'none' ? [] : s.passages).map((p) => ({
    kind: 'doc',
    title: p.name,
    text: p.text,
  }));
  return {
    role,
    source: hit ? 'recorded' : 'verbatim',
    text: hit?.quote ?? '',
    papers: s.papers.length ? s.papers : docs,
    actions: s.actions,
  };
}

/** 這一輪的回答：寫死的句子、模型現場寫的，或沒接模型時的原文。 */
export function answerOf(t: Turn): Answer {
  const { role, s } = t;
  if (t.fixed)
    return {
      role,
      source: 'fixed',
      text: t.finalText,
      papers: t.offline ? s.papers : [],
      actions: [],
      ...t.zh,
    };
  if (t.offline) return offlineAnswer(t);
  return {
    role,
    source: 'live',
    text: t.finalText,
    papers: [],
    actions: s.actions,
    ...(t.served ? { model: t.served } : {}),
  };
}
