import { describe, expect, it } from 'vitest';
import { content, LOCALES } from '../../src/lib/i18n';
import {
  AWAIT_STEP,
  STEPS,
  canEnter,
  focusOf,
  init,
  peek,
  pieces,
  reduce,
  stepOf,
  warmupPending,
  type Action,
  type StationState,
} from '../../src/lib/station-machine';

const station = content('zh-hant').station[2]!;
const run = (actions: Action[], from: StationState = init(station)) =>
  actions.reduce((s, a) => reduce(station, s, a), from);
/** 從目前的節拍一路按「下一步」，直到換你動手。 */
const toAct = (from: StationState = init(station)) => {
  let s = from;
  for (let i = 0; i < 10 && s.beat !== 'act'; i++) s = reduce(station, s, { type: 'next' });
  return s;
};
const next: Action = { type: 'next' };

describe('一步一步引導', () => {
  it('一進站先讀情境，透視窗還沒打開', () => {
    const s = init(station);
    expect(s.beat).toBe('scene');
    expect(stepOf(s)).toBe(0);
    expect(focusOf(station, s)).toEqual(['chat']);
  });

  it('第一次完整走透視窗的 5 步，每一步看不同的地方，最後換你動手', () => {
    const beats = [];
    let s = run([next]);
    for (let i = 0; i < STEPS; i++) {
      beats.push([s.beat, s.step, focusOf(station, s).join('+')]);
      s = reduce(station, s, next);
    }
    expect(beats).toEqual([
      ['walk', 1, 'chat'],
      ['walk', 2, 'shelf'],
      ['walk', 3, 'paper'],
      ['walk', 4, 'paper'],
      ['walk', 5, 'chat+tries'],
    ]);
    expect(s.beat).toBe('act');
    expect(s.walked).toBe(true);
  });

  it('上一步可以退回去，退到底回到情境', () => {
    const s = run([next, next, { type: 'back' }, { type: 'back' }]);
    expect(s.beat).toBe('scene');
  });

  it('動手和猜的時候，沒有「下一步」可以跳過', () => {
    const atAct = toAct();
    expect(reduce(station, atAct, next)).toBe(atAct);
  });

  it('看過一次之後，下一關的透視窗從第 3 步「放上紙」看起', () => {
    const s = run([{ type: 'line', doc: 'old' }, next, next], toAct());
    expect(s.level).toBe(1);
    expect([s.beat, s.step]).toEqual(['walk', 3]);
  });

  it('可以從頭再看一次透視窗', () => {
    const s = run([{ type: 'rewatch' }], toAct());
    expect([s.beat, s.step]).toEqual(['walk', 1]);
  });
});

describe('第 1 關：找出兇手', () => {
  it('要先走到「換你動手」才能點紙上的行', () => {
    const s = run([{ type: 'line', doc: 'old' }]);
    expect(s.levels[0]!.done).toBe(false);
  });

  it('點錯的行只會累積提示，不會過關', () => {
    const s = run(
      [
        { type: 'line', doc: 'use' },
        { type: 'line', doc: 'system' },
      ],
      toAct(),
    );
    expect(s.levels[0]!.done).toBe(false);
    expect(s.levels[0]!.wrong).toBe(2);
    expect(s.beat).toBe('act');
  });

  it('點錯兩次後，舊文案那行出現第二層提示', () => {
    const s = run(
      [
        { type: 'line', doc: 'use' },
        { type: 'line', doc: 'use' },
      ],
      toAct(),
    );
    expect(peek(station, s).paper.find((l) => l.key === 'old')!.nudge).toBe(true);
  });

  it('點中舊文案就過關，看這關學到的，第 2 關解鎖', () => {
    const s = run([{ type: 'line', doc: 'old' }], toAct());
    expect(s.levels[0]!.done).toBe(true);
    expect(s.beat).toBe('done');
    expect(focusOf(station, s)).toContain('result');
    expect(canEnter(s, 1)).toBe(true);
    expect(peek(station, s).paper.find((l) => l.key === 'old')!.hi).toBe(true);
  });

  it('還沒過前一關，不能跳到後面', () => {
    expect(run([{ type: 'go', level: 2 }]).level).toBe(0);
  });
});

describe('第 2 關：先猜再看', () => {
  const atTwo = toAct(run([{ type: 'line', doc: 'old' }, next], toAct()));

  it('選 FAQ 後先看新的紙，回答蓋住', () => {
    const s = run([{ type: 'choose', option: 'faq' }], atTwo);
    expect([s.beat, s.step]).toEqual(['walk', 3]);
    expect(s.levels[1]!.awaiting).toBe(true);
    const v = peek(station, s);
    expect(v.paper.filter((l) => l.kind === 'doc').map((l) => l.key)).toEqual(['faq', 'swap']);
    expect(v.tries).toBeNull();
  });

  it('看完紙換你猜，透視窗停在「模型讀紙」', () => {
    const s = run([{ type: 'choose', option: 'faq' }, next], atTwo);
    expect(s.beat).toBe('predict');
    expect(stepOf(s)).toBe(AWAIT_STEP);
    expect(peek(station, s).answerVisible).toBe(false);
  });

  it('猜完才揭曉，並記下你猜的和她答的', () => {
    const s = run([{ type: 'choose', option: 'faq' }, next, { type: 'predict', guess: 'yes' }], atTwo);
    expect(s.beat).toBe('reveal');
    expect(s.levels[1]!.done).toBe(true);
    expect(s.levels[1]!.prediction).toEqual({ guess: 'yes', actual: 'unsure' });
    expect(peek(station, s).tries).toEqual(['unsure', 'unsure', 'unsure']);
  });

  it('選商品頁不會過關，揭曉後回到動手再選一次', () => {
    const s = run([{ type: 'choose', option: 'page' }, next, { type: 'predict', guess: 'no' }, next], atTwo);
    expect(s.levels[1]!.done).toBe(false);
    expect(s.beat).toBe('act');
  });

  it('再按一次已經選好的選項，不會重來一遍', () => {
    const s = run([{ type: 'choose', option: 'page' }, next, { type: 'predict', guess: 'no' }, next], atTwo);
    expect(reduce(station, s, { type: 'choose', option: 'page' })).toBe(s);
  });

  it('FAQ 篩掉舊文案時，文件櫃把它劃掉', () => {
    const s = run([{ type: 'choose', option: 'faq' }, next, { type: 'predict', guess: 'skip' }], atTwo);
    expect(peek(station, s).shelf.find((d) => d.key === 'old')!.cut).toBe(true);
  });
});

describe('第 3 關：把文件改對', () => {
  it('改好之後 3 次都答可以退，三片碎片到齊', () => {
    let s = run([{ type: 'line', doc: 'old' }, next], toAct());
    s = run(
      [{ type: 'choose', option: 'faq' }, next, { type: 'predict', guess: 'unsure' }, next, next],
      toAct(s),
    );
    expect(s.level).toBe(2);
    s = run([{ type: 'fix' }, next, { type: 'predict', guess: 'yes' }], toAct(s));
    expect(peek(station, s).tries).toEqual(['yes', 'yes', 'yes']);
    expect(pieces(s)).toBe(3);
    expect(run([next], s).beat).toBe('done');
  });
});

describe('透視窗的播放順序', () => {
  it('第 2 步文件亮起、第 3 步寫上紙、第 5 步才有回答', () => {
    const s = init(station);
    expect(peek(station, s, 1).shelf.some((d) => d.lit)).toBe(false);
    expect(peek(station, s, 2).shelf.some((d) => d.lit)).toBe(true);
    expect(peek(station, s, 2).paper[1]!.text).toBeNull();
    expect(peek(station, s, 3).paper[1]!.text).not.toBeNull();
    expect(peek(station, s, 4).answerVisible).toBe(false);
    expect(peek(station, s, 5).answerVisible).toBe(true);
  });
});

describe('回來的讀者', () => {
  it('已過的關卡從存檔恢復，停在第一個沒過的關，從情境開始', () => {
    const s = init(station, [1, 2]);
    expect(s.level).toBe(2);
    expect(s.beat).toBe('scene');
    expect(s.walked).toBe(true);
    expect(pieces(s)).toBe(2);
  });
});

describe('三種語系的關卡結構一致', () => {
  it.each(LOCALES)('%s', (locale) => {
    const other = content(locale).station[2]!;
    const shape = (st: typeof station) =>
      st.levels.map((l) => ({
        task: l.task.type,
        states: Object.fromEntries(
          Object.entries(l.states).map(([k, v]) => [k, [v.paper, v.tries, v.cut ?? []]]),
        ),
      }));
    expect(shape(other)).toEqual(shape(station));
  });
});

describe('第 1 站：開場先猜一題，第 1 關二選一', () => {
  const one = content('zh-hant').station[1]!;
  const go = (actions: Action[], from: StationState = init(one)) =>
    actions.reduce((s, a) => reduce(one, s, a), from);
  const toAct1 = (from: StationState) => {
    let s = from;
    for (let i = 0; i < 10 && s.beat !== 'act'; i++) s = reduce(one, s, next);
    return s;
  };

  it('還沒答開場那一題，不能打開透視窗', () => {
    const s = init(one);
    expect(warmupPending(one, s)).toBe(true);
    expect(go([next])).toEqual(s);
  });

  it('答了（或跳過）之後才往下走；不在選項裡的答案不算', () => {
    expect(go([{ type: 'warmup', pick: '99 次' }]).warmup).toBeNull();
    const answered = go([{ type: 'warmup', pick: one.warmup!.answer }]);
    expect(answered.warmup).toBe(one.warmup!.answer);
    expect(answered.beat).toBe('scene');
    expect(go([next], answered).beat).toBe('walk');
    expect(go([{ type: 'warmup', pick: 'skip' }, next]).beat).toBe('walk');
  });

  it('過了任何一關再回來，不再問開場那一題', () => {
    expect(warmupPending(one, init(one, [1]))).toBe(false);
  });

  it('答案和書一致：同一句問 10 次，一次也沒說出天數', () => {
    expect(one.warmup!.answer).toBe('0 次');
  });

  it('選「讓模型先想一下」不過關，她照樣說成店規；改選接上那一句才過關', () => {
    let s = toAct1(go([{ type: 'warmup', pick: 'skip' }]));
    s = reduce(one, s, { type: 'choose', option: 'think' });
    for (let i = 0; i < 5 && s.beat === 'walk'; i++) s = reduce(one, s, next);
    s = reduce(one, s, { type: 'predict', guess: 'no' });
    expect(s.beat).toBe('reveal');
    expect(s.levels[0]!.done).toBe(false);
    expect(s.levels[0]!.prediction).toEqual({ guess: 'no', actual: 'no' });
    s = reduce(one, s, next);
    expect(s.beat).toBe('act');
    s = reduce(one, s, { type: 'choose', option: 'rule' });
    for (let i = 0; i < 5 && s.beat === 'walk'; i++) s = reduce(one, s, next);
    s = reduce(one, s, { type: 'predict', guess: 'unsure' });
    expect(s.levels[0]!.done).toBe(true);
  });
});
