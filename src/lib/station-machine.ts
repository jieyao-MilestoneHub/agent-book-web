/**
 * 一站三關的狀態，寫成純函式，方便測試。
 *
 * 每一關拆成幾個「節拍」，畫面一次只要讀者看一個地方、做一件事：
 *
 *   scene   先讀情境：顧客問了什麼、小晴怎麼答
 *   walk    一步一步看透視窗（第一次從第 1 步看起，之後從第 3 步「放上紙」看起）
 *   act     換你動手：點出那一行、做決定、改文件
 *   predict 先猜：紙已經換好，回答還沒出來
 *   reveal  揭曉：她的回答、問 3 次的結果、你猜的對不對
 *   done    過關：這關學到的
 *
 * 對應設計稿 Station.dc.html 的 renderVals()，另外加上「先猜再看」與逐步引導。
 */
import { ASK_SLOT } from './schema';
import type { Level, LevelStateView, OutcomeKind, StationContent } from './schema';

export const STEPS = 5;
/** 等讀者猜的時候，透視窗停在第 4 步「模型讀紙」，回答還沒出來。 */
export const AWAIT_STEP = 4;
/** 第一次之後，透視窗從第 3 步「放上紙」看起：那張紙才是每一關變化的地方。 */
export const SHORT_WALK_FROM = 3;

export type Guess = OutcomeKind | 'skip';
export type Beat = 'scene' | 'walk' | 'act' | 'predict' | 'reveal' | 'done';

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
  /** 換到現在這個狀態之前的狀態，用來比對紙上多了、少了什麼。 */
  prev: string | null;
}

export interface StationState {
  level: number; // 0、1、2
  levels: LevelProgress[];
  beat: Beat;
  /** 走透視窗時停在第幾步（1 到 5）；其他節拍由 stepOf() 推算。 */
  step: number;
  /** 讀者是否已經完整走過一次透視窗。 */
  walked: boolean;
}

export type Action =
  | { type: 'go'; level: number }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'rewatch' }
  | { type: 'line'; doc: string }
  | { type: 'choose'; option: string }
  | { type: 'fix' }
  | { type: 'predict'; guess: Guess }
  | { type: 'step'; step: number };

const startOf = (level: Level, done: boolean): LevelProgress => ({
  state: done ? level.win : level.start,
  awaiting: false,
  prediction: null,
  wrong: 0,
  done,
  seen: done ? [level.start, level.win] : [level.start],
  prev: null,
});

export function init(station: StationContent, doneLevels: number[] = []): StationState {
  const levels = station.levels.map((l, i) => startOf(l, doneLevels.includes(i + 1)));
  const first = levels.findIndex((l) => !l.done);
  const level = first === -1 ? 0 : first;
  return {
    level,
    levels,
    beat: levels[level]!.done ? 'done' : 'scene',
    step: 0,
    walked: doneLevels.length > 0,
  };
}

export const canEnter = (s: StationState, level: number): boolean =>
  level === 0 || Boolean(s.levels[level - 1]?.done);

export const kindOf = (view: LevelStateView): OutcomeKind => view.tries[0] ?? 'no';

/** 透視窗現在播到第幾步：0 是還沒打開，5 是她回答完。 */
export function stepOf(s: StationState): number {
  switch (s.beat) {
    case 'scene':
      return 0;
    case 'walk':
      return s.step;
    case 'predict':
      return AWAIT_STEP;
    default:
      return STEPS;
  }
}

/** 這一次走透視窗從第幾步開始。 */
export const walkStart = (s: StationState): number => (s.walked ? SHORT_WALK_FROM : 1);

const patch = (s: StationState, i: number, next: Partial<LevelProgress>): StationState => ({
  ...s,
  levels: s.levels.map((l, j) => (j === i ? { ...l, ...next } : l)),
});

/** 換到新的狀態。沒看過的：先看新的紙，再猜；看過的：直接揭曉。 */
const moveTo = (s: StationState, level: Level, target: string): StationState => {
  const cur = s.levels[s.level]!;
  const seen = cur.seen.includes(target);
  const next = patch(s, s.level, {
    state: target,
    awaiting: !seen,
    prediction: null,
    done: seen ? cur.done || target === level.win : cur.done,
    prev: cur.state,
  });
  return seen ? { ...next, beat: 'reveal' } : { ...next, beat: 'walk', step: SHORT_WALK_FROM };
};

export function reduce(station: StationContent, s: StationState, action: Action): StationState {
  const level = station.levels[s.level];
  const cur = s.levels[s.level];
  if (!level || !cur) return s;

  switch (action.type) {
    case 'go': {
      if (!canEnter(s, action.level) || action.level === s.level) return s;
      const lp = s.levels[action.level]!;
      return { ...s, level: action.level, beat: lp.done ? 'done' : 'scene', step: 0 };
    }

    case 'next':
      switch (s.beat) {
        case 'scene':
          return { ...s, beat: 'walk', step: walkStart(s) };
        case 'walk':
          if (cur.awaiting && s.step >= SHORT_WALK_FROM) return { ...s, beat: 'predict' };
          if (s.step < STEPS) return { ...s, step: s.step + 1 };
          return { ...s, walked: true, beat: cur.done ? 'done' : 'act' };
        case 'reveal':
          return { ...s, beat: cur.done ? 'done' : 'act' };
        case 'done': {
          const nextLevel = s.level + 1;
          if (nextLevel >= station.levels.length) return s;
          return reduce(station, s, { type: 'go', level: nextLevel });
        }
        default:
          return s; // act 和 predict 要讀者自己動手，沒有「下一步」
      }

    case 'back':
      switch (s.beat) {
        case 'walk':
          if (cur.awaiting) return s; // 剛換的紙，往回沒有東西可看
          // 第 1 步沒有上一步；從第 3 步看起的那幾次，也可以往回看第 1、2 步
          return s.step > 1 ? { ...s, step: s.step - 1 } : s;
        case 'act':
          return { ...s, beat: 'walk', step: STEPS };
        case 'predict':
          return { ...s, beat: 'walk', step: SHORT_WALK_FROM };
        default:
          return s;
      }

    case 'step':
      // 透視窗的步驟可以直接點：走透視窗的時候，看過的步驟（或整個看過一次之後的任何一步）
      if (s.beat !== 'walk' || cur.awaiting) return s;
      if (action.step < 1 || action.step > STEPS || action.step === s.step) return s;
      if (!s.walked && action.step > s.step) return s;
      return { ...s, step: action.step };

    case 'rewatch':
      if (s.beat !== 'act' && s.beat !== 'done') return s;
      return { ...s, beat: 'walk', step: 1, walked: false };

    case 'line': {
      if (s.beat !== 'act' || level.task.type !== 'find-line' || cur.done) return s;
      if (action.doc === level.task.answer)
        return {
          ...patch(s, s.level, { state: level.win, done: true, seen: [...cur.seen, level.win] }),
          beat: 'done',
        };
      return patch(s, s.level, { wrong: cur.wrong + 1 });
    }

    case 'choose': {
      if (s.beat !== 'act' || level.task.type !== 'choose') return s;
      const option = level.task.options.find((o) => o.id === action.option);
      if (!option) return s;
      // 選的就是現在這一個：不必再看一次紙，直接把這個選項的結果和說明攤出來
      if (option.state === cur.state)
        return {
          ...patch(s, s.level, { prediction: null, done: cur.done || option.state === level.win }),
          beat: 'reveal',
        };
      return moveTo(s, level, option.state);
    }

    case 'fix': {
      if (s.beat !== 'act' || level.task.type !== 'fix' || cur.state === level.task.state) return s;
      return moveTo(s, level, level.task.state);
    }

    case 'predict': {
      if (s.beat !== 'predict' || !cur.awaiting) return s;
      const view = level.states[cur.state];
      if (!view) return s;
      return {
        ...patch(s, s.level, {
          awaiting: false,
          prediction: { guess: action.guess, actual: kindOf(view) },
          seen: [...cur.seen, cur.state],
          done: cur.done || cur.state === level.win,
        }),
        beat: 'reveal',
      };
    }
  }
}

export const pieces = (s: StationState): number => s.levels.filter((l) => l.done).length;

/** 某一關正在選的選項（第 2 關按鈕的按下狀態）。 */
export function chosen(level: Level, lp: LevelProgress): string | null {
  if (level.task.type !== 'choose') return null;
  return level.task.options.find((o) => o.state === lp.state)?.id ?? null;
}

// ---- 這一拍要讀者看哪裡 ----------------------------------------------------

export type Region = 'chat' | 'shelf' | 'paper' | 'tries' | 'result';

/** 每一拍的焦點區域；其他區域會淡下去，讓讀者知道現在看哪裡。 */
export function focusOf(station: StationContent, s: StationState): Region[] {
  const task = station.levels[s.level]!.task;
  const hasShelf = Boolean(station.shelf);
  switch (s.beat) {
    case 'scene':
      return ['chat'];
    case 'walk': {
      const custom = station.pipeline[s.step - 1]?.focus;
      if (custom) return custom.filter((r) => hasShelf || r !== 'shelf') as Region[];
      // 預設：1 顧客問、2 準備資料（清單亮起）、3 放上紙、4 模型讀紙、5 回答
      const defaults: Region[][] = [
        ['chat'],
        [hasShelf ? 'shelf' : 'paper'],
        ['paper'],
        ['paper'],
        ['chat', 'tries'],
      ];
      return defaults[s.step - 1]!;
    }
    case 'act':
      return task.type === 'find-line' ? ['paper'] : ['paper', 'chat'];
    case 'predict':
      return ['paper'];
    case 'reveal':
      return ['chat', 'tries'];
    case 'done':
      return ['result']; // 紙上那一行已經用螢光筆標出來，外框只給「這關學到的」
  }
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
    /** 這一行左邊的標籤：文件自己的 tag，沒有就照站裡的 itemTag 編號。 */
    tag: string | null;
    /** 比上一個狀態多出來的一行（換了一張紙之後才有）。 */
    fresh: boolean;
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
 * step 是透視窗播到第幾步（0 到 5），預設依目前的節拍推算。
 * 文件在第 2 步亮起、紙在第 3 步寫上、回答和「問 3 次」在第 5 步出來。
 */
export function peek(station: StationContent, s: StationState, step: number = stepOf(s)): PeekView {
  const level = station.levels[s.level]!;
  const lp = s.levels[s.level]!;
  const view = level.states[lp.state]!;
  const reveal = !lp.awaiting && step >= STEPS;
  const nudgeDoc = level.task.type === 'find-line' && !lp.done && lp.wrong >= 2 ? level.task.answer : null;
  const diff = paperDiff(level, lp);
  const docKeys = view.paper.filter((k) => k !== ASK_SLOT);
  const askLine = {
    key: 'ask',
    kind: 'ask' as const,
    index: 0,
    tag: null,
    fresh: false,
    name: null,
    text: level.ask,
    hi: false,
    nudge: false,
  };
  const lines = view.paper.map((key) => {
    if (key === ASK_SLOT) return askLine;
    const doc = station.docs[key]!;
    return {
      key,
      kind: 'doc' as const,
      index: docKeys.indexOf(key) + 1,
      tag: doc.tag ?? null,
      fresh: step >= 3 && diff.added.includes(key),
      name: step >= 3 ? doc.name : null,
      text: step >= 3 ? doc.text : null,
      hi: step >= 3 && Boolean(view.highlight?.includes(key)),
      nudge: step >= 3 && key === nudgeDoc,
    };
  });
  if (!view.paper.includes(ASK_SLOT)) lines.push(askLine);

  return {
    pipeline: Array.from({ length: STEPS }, (_, i) =>
      i + 1 < step ? 'past' : i + 1 === step ? 'current' : 'future',
    ),
    shelf: (view.shelf ?? []).map((key) => ({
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
        tag: null,
        fresh: false,
        name: null,
        text: station.system.text,
        hi: false,
        nudge: false,
      },
      ...lines,
    ],
    tries: reveal ? view.tries : null,
    note: step >= 3 && !lp.awaiting && s.beat !== 'walk' ? (view.note ?? null) : null,
    answerVisible: reveal,
  };
}

/**
 * 換了一張紙之後，跟上一個狀態比：紙上多了哪幾行、少了哪幾行。
 * 還沒換過（剛進這一關）時兩邊都是空的。
 */
export function paperDiff(level: Level, lp: LevelProgress): { added: string[]; removed: string[] } {
  if (!lp.prev || lp.prev === lp.state) return { added: [], removed: [] };
  const before = (level.states[lp.prev]?.paper ?? []).filter((k) => k !== ASK_SLOT);
  const after = (level.states[lp.state]?.paper ?? []).filter((k) => k !== ASK_SLOT);
  return {
    added: after.filter((k) => !before.includes(k)),
    removed: before.filter((k) => !after.includes(k)),
  };
}

/**
 * 「問好幾次」的結果怎麼顯示：3 次以內一次一格；超過 3 次（例如第 1 章問 10 次）
 * 合併成「✗ × 7、△ × 3」這樣的計數，畫面不會被十個小格塞滿。
 */
export function groupTries(tries: OutcomeKind[]): { kind: OutcomeKind; count: number }[] {
  if (tries.length <= 3) return tries.map((kind) => ({ kind, count: 1 }));
  const order: OutcomeKind[] = [];
  const counts = new Map<OutcomeKind, number>();
  for (const k of tries) {
    if (!counts.has(k)) order.push(k);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return order.map((kind) => ({ kind, count: counts.get(kind)! }));
}
