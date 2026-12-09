/**
 * 一站三關的狀態，寫成純函式，方便測試。
 * 對應設計稿 Station.dc.html 的 renderVals()，另外加上「先猜再看」：
 * 讀者每做一個新決定，先看到她拿到的那張紙，猜她會怎麼答，再揭曉。
 */
import type { Level, LevelStateView, OutcomeKind, StationContent } from './schema';

export const STEPS = 5;
/** 等讀者猜的時候，透視窗停在第 4 步「模型讀紙」，回答還沒出來。 */
export const AWAIT_STEP = 4;

export type Guess = OutcomeKind | 'skip';

export interface LevelProgress {
  state: string;
  /** 換了一張紙、還沒揭曉回答，正在等讀者猜。 */
  awaiting: boolean;
  prediction: { guess: Guess; actual: OutcomeKind } | null;
  /** 第 1 關點錯的次數，用來給第二層提示。 */
  wrong: number;
  done: boolean;
  /** 這一關已經揭曉過的狀態；看過的不再要求猜。 */
  seen: string[];
}

export interface StationState {
  level: number; // 0、1、2
  levels: LevelProgress[];
}

export type Action =
  | { type: 'go'; level: number }
  | { type: 'line'; doc: string }
  | { type: 'choose'; option: string }
  | { type: 'fix' }
  | { type: 'predict'; guess: Guess };

const startOf = (level: Level, done: boolean): LevelProgress => ({
  state: done ? level.win : level.start,
  awaiting: false,
  prediction: null,
  wrong: 0,
  done,
  seen: done ? [level.start, level.win] : [level.start],
});

export function init(station: StationContent, doneLevels: number[] = []): StationState {
  const levels = station.levels.map((l, i) => startOf(l, doneLevels.includes(i + 1)));
  const first = levels.findIndex((l) => !l.done);
  return { level: first === -1 ? 0 : first, levels };
}

export const canEnter = (s: StationState, level: number): boolean =>
  level === 0 || Boolean(s.levels[level - 1]?.done);

export const kindOf = (view: LevelStateView): OutcomeKind => view.tries[0] ?? 'no';

const patch = (s: StationState, i: number, next: Partial<LevelProgress>): StationState => ({
  ...s,
  levels: s.levels.map((l, j) => (j === i ? { ...l, ...next } : l)),
});

/** 換到新的狀態。沒看過的就先等讀者猜；看過的直接揭曉。 */
const moveTo = (s: StationState, level: Level, target: string): StationState => {
  const cur = s.levels[s.level];
  if (!cur) return s;
  const seen = cur.seen.includes(target);
  return patch(s, s.level, {
    state: target,
    awaiting: !seen,
    prediction: null,
    done: seen ? cur.done || target === level.win : cur.done,
  });
};

export function reduce(station: StationContent, s: StationState, action: Action): StationState {
  const level = station.levels[s.level];
  const cur = s.levels[s.level];
  if (!level || !cur) return s;

  switch (action.type) {
    case 'go':
      return canEnter(s, action.level) && action.level !== s.level ? { ...s, level: action.level } : s;

    case 'line': {
      if (level.task.type !== 'find-line' || cur.done) return s;
      if (action.doc === level.task.answer)
        return patch(s, s.level, { state: level.win, done: true, seen: [...cur.seen, level.win] });
      return patch(s, s.level, { wrong: cur.wrong + 1 });
    }

    case 'choose': {
      if (level.task.type !== 'choose' || cur.awaiting) return s;
      const option = level.task.options.find((o) => o.id === action.option);
      return option && option.state !== cur.state ? moveTo(s, level, option.state) : s;
    }

    case 'fix': {
      if (level.task.type !== 'fix' || cur.awaiting || cur.state === level.task.state) return s;
      return moveTo(s, level, level.task.state);
    }

    case 'predict': {
      if (!cur.awaiting) return s;
      const view = level.states[cur.state];
      if (!view) return s;
      return patch(s, s.level, {
        awaiting: false,
        prediction: { guess: action.guess, actual: kindOf(view) },
        seen: [...cur.seen, cur.state],
        done: cur.done || cur.state === level.win,
      });
    }
  }
}

export const pieces = (s: StationState): number => s.levels.filter((l) => l.done).length;

/** 某一關正在選的選項（第 2 關按鈕的按下狀態）。 */
export function chosen(level: Level, lp: LevelProgress): string | null {
  if (level.task.type !== 'choose') return null;
  return level.task.options.find((o) => o.state === lp.state)?.id ?? null;
}

// ---- 透視窗要畫什麼 -------------------------------------------------------

export type StepStatus = 'past' | 'current' | 'future';

export interface PeekView {
  pipeline: StepStatus[];
  shelf: { key: string; name: string; lit: boolean; cut: boolean }[];
  paper: {
    key: string;
    kind: 'system' | 'doc' | 'ask';
    index: number;
    /** 文件名稱；系統提示和顧客那行沒有。還沒寫上紙時是 null。 */
    name: string | null;
    text: string | null;
    hi: boolean;
    nudge: boolean;
  }[];
  tries: OutcomeKind[] | null;
  note: string | null;
  answerVisible: boolean;
}

/**
 * step 是透視窗播到第幾步（0 到 5）。0 是還沒開始；5 是她回答完。
 * 文件在第 2 步亮起、紙在第 3 步寫上、回答和「問 3 次」在第 5 步出來。
 */
export function peek(station: StationContent, s: StationState, step: number): PeekView {
  const level = station.levels[s.level]!;
  const lp = s.levels[s.level]!;
  const view = level.states[lp.state]!;
  const reveal = !lp.awaiting && step >= STEPS;
  const nudgeDoc = level.task.type === 'find-line' && !lp.done && lp.wrong >= 2 ? level.task.answer : null;

  return {
    pipeline: Array.from({ length: STEPS }, (_, i) =>
      i + 1 < step ? 'past' : i + 1 === step ? 'current' : 'future',
    ),
    shelf: view.shelf.map((key) => ({
      key,
      name: station.docs[key]!.name,
      lit: step >= 2 && view.paper.includes(key),
      cut: Boolean(view.cut?.includes(key)),
    })),
    paper: [
      {
        key: 'system',
        kind: 'system',
        index: 0,
        name: null,
        text: station.system.text,
        hi: false,
        nudge: false,
      },
      ...view.paper.map((key, i) => ({
        key,
        kind: 'doc' as const,
        index: i + 1,
        name: step >= 3 ? station.docs[key]!.name : null,
        text: step >= 3 ? station.docs[key]!.text : null,
        hi: step >= 3 && Boolean(view.highlight?.includes(key)),
        nudge: step >= 3 && key === nudgeDoc,
      })),
      { key: 'ask', kind: 'ask', index: 0, name: null, text: level.ask, hi: false, nudge: false },
    ],
    tries: reveal ? view.tries : null,
    note: step >= 3 && !lp.awaiting ? (view.note ?? null) : null,
    answerVisible: reveal,
  };
}
