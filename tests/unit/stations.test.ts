/**
 * 每一站的資料都要能從頭玩到尾，三種語系的結構也要一致。
 * 只測一站：npx vitest run tests/unit/stations.test.ts -t "第 03 站"
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { content, LOCALES, pad, playableStations } from '../../src/lib/i18n';
import {
  init,
  pieces,
  reduce,
  warmupPending,
  type Action,
  type StationState,
} from '../../src/lib/station-machine';
import type { StationContent } from '../../src/lib/schema';

const nums = Object.keys(content('zh-hant').station)
  .map(Number)
  .sort((a, b) => a - b);

/** 照書裡採用的做法，一關一關玩到過關。 */
function playThrough(station: StationContent): StationState {
  let s = init(station);
  const step = (a: Action) => (s = reduce(station, s, a));
  station.levels.forEach((level, i) => {
    expect(s.level, `應該在第 ${i + 1} 關`).toBe(i);
    if (warmupPending(station, s)) step({ type: 'warmup', pick: station.warmup!.answer });
    for (let k = 0; k < 10 && s.beat !== 'act'; k++) step({ type: 'next' });
    expect(s.beat, `第 ${i + 1} 關走不到「換你動手」`).toBe('act');
    const task = level.task;
    if (task.type === 'find-line') step({ type: 'line', doc: task.answer });
    else {
      step(
        task.type === 'choose'
          ? { type: 'choose', option: task.options.find((o) => o.state === level.win)!.id }
          : { type: 'fix' },
      );
      for (let k = 0; k < 5 && s.beat === 'walk'; k++) step({ type: 'next' });
      if (s.beat === 'predict') step({ type: 'predict', guess: 'skip' });
      if (s.beat === 'reveal') step({ type: 'next' });
    }
    expect(s.levels[i]!.done, `第 ${i + 1} 關沒有過關`).toBe(true);
    expect(s.beat).toBe('done');
    if (i < station.levels.length - 1) step({ type: 'next' });
  });
  return s;
}

const shape = (st: StationContent) => ({
  docs: Object.keys(st.docs).sort(),
  shelf: Boolean(st.shelf),
  levels: st.levels.map((l) => ({
    task: l.task.type,
    answer: l.task.type === 'find-line' ? l.task.answer : null,
    options: l.task.type === 'choose' ? l.task.options.map((o) => [o.id, o.state]) : null,
    start: l.start,
    win: l.win,
    states: Object.fromEntries(
      Object.entries(l.states).map(([k, v]) => [
        k,
        [v.shelf, v.paper, v.tries, v.cut ?? [], v.highlight ?? []],
      ]),
    ),
  })),
});

for (const num of nums) {
  describe(`第 ${pad(num)} 站`, () => {
    const station = content('zh-hant').station[num]!;

    it('照書裡的做法可以從頭玩到尾，拿到三片碎片', () => {
      expect(pieces(playThrough(station))).toBe(3);
    });

    it('第 1 關點的那一行，一開始就在紙上', () => {
      station.levels.forEach((level, i) => {
        if (level.task.type !== 'find-line') return;
        expect(level.states[level.start]!.paper, `第 ${i + 1} 關`).toContain(level.task.answer);
      });
    });

    it.each(LOCALES)('%s 有這一站，結構和繁體中文一致', (locale) => {
      const other = content(locale).station[num];
      expect(other, `${locale} 缺少第 ${num} 站`).toBeDefined();
      expect(shape(other!)).toEqual(shape(station));
    });
  });
}

describe('分享預覽圖', () => {
  // 圖由 scripts/gen-og.mjs 產生並提交；開新站或改站名後要重跑 npm run gen:og
  it.each(LOCALES)('%s：首頁和每個開放的站都有一張', (locale) => {
    const files = ['home.png', ...playableStations(locale).map((n) => `station-${pad(n)}.png`)];
    const missing = files.filter((f) => !existsSync(resolve(__dirname, `../../public/og/${locale}/${f}`)));
    expect(missing, '缺圖，請跑 npm run gen:og').toEqual([]);
  });
});
