import { describe, expect, it } from 'vitest';
import {
  addTerm,
  empty,
  load,
  markDone,
  markLevel,
  parse,
  save,
  statuses,
  STORAGE_KEY,
} from '../../src/lib/progress';
import { content } from '../../src/lib/i18n';

const stations = content('zh-hant').stations.stations;

describe('進度存檔', () => {
  it('壞掉或看不懂的資料當作從頭開始', () => {
    expect(parse(null)).toEqual(empty());
    expect(parse('{')).toEqual(empty());
    expect(parse('[]')).toEqual(empty());
    expect(parse(JSON.stringify({ v: 99, done: { '02': 'x' } }))).toEqual(empty());
  });

  it('只留下合法的欄位', () => {
    const p = parse(
      JSON.stringify({
        v: 1,
        levels: { '02': [1, 2, 7, 'x'] },
        done: { '02': '2026-12-09T00:00:00.000Z', '03': 5 },
        terms: ['02-1', '02-1'],
        extra: 'drop',
      }),
    );
    expect(p).toEqual({
      v: 1,
      levels: { '02': [1, 2] },
      done: { '02': '2026-12-09T00:00:00.000Z' },
      terms: ['02-1'],
    });
  });

  it('寫入後讀得回來', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    };
    const p = addTerm(markDone(markLevel(empty(), 2, 1), 2, new Date('2026-12-09T00:00:00Z')), 2, 1);
    save(p, storage);
    expect(mem.has(STORAGE_KEY)).toBe(true);
    expect(load(storage)).toEqual(p);
  });

  it('瀏覽器擋掉儲存時不會出錯', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(load(broken)).toEqual(empty());
    expect(() => save(empty(), broken)).not.toThrow();
  });
});

describe('地圖上每一站的狀態', () => {
  it('一開始：第 1 站是這一站，還沒開放的站標製作中', () => {
    const st = statuses(empty(), stations);
    expect(st[1]).toBe('now');
    expect(Object.values(st).filter((s) => s === 'now')).toHaveLength(1);
    for (const s of stations) if (!s.playable) expect(st[s.num]).toBe('soon');
    // 其他已開放的站要顯示「可以進入」，不能標成製作中
    for (const s of stations) if (s.playable && s.num !== 1) expect(st[s.num]).toBe('open');
  });

  it('走完第 1 站，第 2 站變成這一站', () => {
    const st = statuses(markDone(empty(), 1), stations);
    expect(st[1]).toBe('done');
    expect(st[2]).toBe('now');
  });

  it('跳著走也可以：走完第 2 站，第 1 站仍是這一站', () => {
    const st = statuses(markDone(empty(), 2), stations);
    expect(st[2]).toBe('done');
    expect(st[1]).toBe('now');
  });
});
