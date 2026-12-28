/**
 * 一輪對話的步驟記錄：替每一步編號、計時、發事件，並把模型的用量加進這一輪的合計。
 * 狀態機（graph.ts）和 Worker 的管線（worker/src/pipeline.ts）共用同一個 Trace，編號才不會重複；
 * 讀者在透視窗看到的每一步，都是從這裡發出去的。
 */
import { roundUsd } from './pricing';
import type { Actor, AssistantEvent, StepKind, TraceStep, TurnTotals } from './types';

type StepOf<K extends StepKind> = Extract<TraceStep, { kind: K }>;
/** 一個步驟裡由那一步自己填的欄位；編號、輪次、種類、誰做的、毫秒數由 Trace 填。 */
export type StepBody<K extends StepKind> = Omit<StepOf<K>, 'id' | 'turn' | 'kind' | 'actor' | 'ms'>;

export const zeroTotals = (): TurnTotals => ({
  modelCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  ms: 0,
});

export class Trace {
  seq = 0;
  totals: TurnTotals = zeroTotals();

  constructor(
    readonly turn: number,
    readonly emit: (event: AssistantEvent) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** 先發 step-start，跑完再發帶著實際毫秒數的 step。 */
  async step<K extends StepKind>(
    { kind, actor, tool }: { kind: K; actor: Actor; tool?: string },
    run: () => Promise<StepBody<K>> | StepBody<K>,
  ): Promise<StepOf<K>> {
    this.seq += 1;
    const id = `${this.turn}-${this.seq}`;
    this.emit({ type: 'step-start', id, kind, actor, ...(tool ? { tool } : {}) });
    const t0 = this.now();
    let body: StepBody<K>;
    try {
      body = await run();
    } catch (error) {
      // 這一步沒有做完（例如額度不夠、模型出錯）：把編號讓出來，下一步用同一個編號，
      // 畫面上那個「進行中」的步驟就會被接手的那一步蓋掉，不會留一個永遠沒有結果的步驟
      this.seq -= 1;
      throw error;
    }
    return this.put({
      id,
      turn: this.turn,
      kind,
      actor,
      ms: Math.max(0, Math.round(this.now() - t0)),
      ...body,
    });
  }

  /** 直接發一個已經知道編號與毫秒數的步驟（例如讀者按下確認之後，更新原本那一步）。 */
  put<K extends StepKind>(
    step: { id: string; turn: number; kind: K; actor: Actor; ms: number } & StepBody<K>,
  ) {
    const done = step as StepOf<K>;
    // 等讀者按確認的時間不算進這一輪花的時間
    if (done.kind !== 'confirm') this.totals.ms += done.ms;
    if (done.usage) {
      this.totals.modelCalls += 1;
      this.totals.inputTokens += done.usage.inputTokens;
      this.totals.outputTokens += done.usage.outputTokens;
      this.totals.costUsd = roundUsd(this.totals.costUsd + (done.costUsd ?? 0));
    }
    this.emit({ type: 'step', step: done });
    return done;
  }
}
