import { describe, expect, it } from 'vitest';
import { content, LOCALES } from '../../src/lib/i18n';
import {
  AWAIT_STEP,
  STEPS,
  canEnter,
  init,
  peek,
  pieces,
  reduce,
  type StationState,
} from '../../src/lib/station-machine';

const station = content('zh-hant').station[2]!;
const run = (actions: Parameters<typeof reduce>[2][], from: StationState = init(station)) =>
  actions.reduce((s, a) => reduce(station, s, a), from);

describe('第 1 關：找出兇手', () => {
  it('點錯的行只會累積提示，不會過關', () => {
    const s = run([
      { type: 'line', doc: 'use' },
      { type: 'line', doc: 'system' },
    ]);
    expect(s.levels[0]!.done).toBe(false);
    expect(s.levels[0]!.wrong).toBe(2);
  });

  it('點錯兩次後，舊文案那行出現第二層提示', () => {
    const s = run([
      { type: 'line', doc: 'use' },
      { type: 'line', doc: 'use' },
    ]);
    const old = peek(station, s, STEPS).paper.find((l) => l.key === 'old')!;
    expect(old.nudge).toBe(true);
  });

  it('點中舊文案就過關，第 2 關解鎖', () => {
    const s = run([{ type: 'line', doc: 'old' }]);
    expect(s.levels[0]!.done).toBe(true);
    expect(canEnter(s, 1)).toBe(true);
    expect(peek(station, s, STEPS).paper.find((l) => l.key === 'old')!.hi).toBe(true);
  });

  it('還沒過前一關，不能跳到後面', () => {
    const s = run([{ type: 'go', level: 2 }]);
    expect(s.level).toBe(0);
  });
});

describe('第 2 關：先猜再看', () => {
  const atTwo = run([
    { type: 'line', doc: 'old' },
    { type: 'go', level: 1 },
  ]);

  it('選 FAQ 後先換上新的紙，回答蓋住等讀者猜', () => {
    const s = run([{ type: 'choose', option: 'faq' }], atTwo);
    const v = peek(station, s, AWAIT_STEP);
    expect(s.levels[1]!.awaiting).toBe(true);
    expect(s.levels[1]!.done).toBe(false);
    expect(v.paper.filter((l) => l.kind === 'doc').map((l) => l.key)).toEqual(['faq', 'swap']);
    expect(v.answerVisible).toBe(false);
    expect(v.tries).toBeNull();
  });

  it('猜完才揭曉，並記下你猜的和她答的', () => {
    const s = run(
      [
        { type: 'choose', option: 'faq' },
        { type: 'predict', guess: 'yes' },
      ],
      atTwo,
    );
    expect(s.levels[1]!.done).toBe(true);
    expect(s.levels[1]!.prediction).toEqual({ guess: 'yes', actual: 'unsure' });
    expect(peek(station, s, STEPS).tries).toEqual(['unsure', 'unsure', 'unsure']);
  });

  it('選商品頁不會過關，舊文案還在紙上', () => {
    const s = run(
      [
        { type: 'choose', option: 'page' },
        { type: 'predict', guess: 'no' },
      ],
      atTwo,
    );
    expect(s.levels[1]!.done).toBe(false);
    expect(peek(station, s, STEPS).paper.some((l) => l.key === 'old')).toBe(true);
  });

  it('看過的結果再選一次，不用再猜', () => {
    const s = run(
      [
        { type: 'choose', option: 'page' },
        { type: 'predict', guess: 'skip' },
        { type: 'choose', option: 'faq' },
        { type: 'predict', guess: 'unsure' },
        { type: 'choose', option: 'page' },
      ],
      atTwo,
    );
    expect(s.levels[1]!.awaiting).toBe(false);
  });

  it('FAQ 篩掉舊文案時，文件櫃把它劃掉', () => {
    const s = run(
      [
        { type: 'choose', option: 'faq' },
        { type: 'predict', guess: 'skip' },
      ],
      atTwo,
    );
    expect(peek(station, s, STEPS).shelf.find((d) => d.key === 'old')!.cut).toBe(true);
  });
});

describe('第 3 關：把文件改對', () => {
  it('改好之後 3 次都答可以退，三片碎片到齊', () => {
    const s = run([
      { type: 'line', doc: 'old' },
      { type: 'go', level: 1 },
      { type: 'choose', option: 'faq' },
      { type: 'predict', guess: 'unsure' },
      { type: 'go', level: 2 },
      { type: 'fix' },
      { type: 'predict', guess: 'yes' },
    ]);
    expect(peek(station, s, STEPS).tries).toEqual(['yes', 'yes', 'yes']);
    expect(pieces(s)).toBe(3);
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
  it('已過的關卡從存檔恢復，停在第一個沒過的關', () => {
    const s = init(station, [1, 2]);
    expect(s.level).toBe(2);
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
