/**
 * /chat 的回應：一行一個事件的 NDJSON 串流。
 *
 * 一輪對話不綁在這個串流上。讀者斷線時串流會被取消，但進行中的模型呼叫還要回來結算，
 * 所以這裡只是「還有人在聽就寫出去」，並且用 signal 告訴那一輪：沒有人在聽了，後面的步驟不用再做。
 */
import type { AssistantEvent } from '../../src/lib/assistant/types';

export interface EventStream {
  /** 交給 Response 的內容。 */
  body: ReadableStream<Uint8Array>;
  /** 寫一個事件；讀者已經斷線就什麼都不做。 */
  emit(event: AssistantEvent): void;
  /** 這一輪跑完了，結束串流。 */
  close(): void;
  /** 讀者斷線（串流被取消）時中止。 */
  signal: AbortSignal;
}

export const openEventStream = (): EventStream => {
  const encoder = new TextEncoder();
  const gone = new AbortController();
  // ReadableStream 的 start 在建構時就同步跑完，所以下面用到 controller 時一定已經有值
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      gone.abort();
    },
  });
  return {
    body,
    signal: gone.signal,
    emit: (event) => {
      if (!gone.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    },
    close: () => {
      if (!gone.signal.aborted) controller.close();
    },
  };
};
