/**
 * 這個 Worker 用到的 Cloudflare 型別，照文件的結構手寫（不安裝 @cloudflare/workers-types）。
 * 2026-12-26 對照（鬧鐘是 2026-12-27）：
 *   developers.cloudflare.com/durable-objects/api/base/
 *   developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
 *   developers.cloudflare.com/durable-objects/api/alarms/
 *   developers.cloudflare.com/durable-objects/best-practices/create-durable-object-stubs-and-send-requests/
 */
declare module 'cloudflare:workers' {
  export interface SqlStorageCursor<T = Record<string, unknown>> extends Iterable<T> {
    toArray(): T[];
    one(): T;
    readonly rowsRead: number;
    readonly rowsWritten: number;
  }
  export interface SqlStorage {
    /** 同步執行；? 的值接在後面當參數。 */
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlStorageCursor<T>;
  }
  export interface DurableObjectStorage {
    sql: SqlStorage;
    transactionSync<T>(callback: () => T): T;
    /** 目前訂的鬧鐘是哪一刻（毫秒）；沒有訂就是 null。 */
    getAlarm(): Promise<number | null>;
    /** 已經有一個的話會蓋掉。 */
    setAlarm(scheduledTimeMs: number): Promise<void>;
  }
  export interface DurableObjectState {
    storage: DurableObjectStorage;
  }
  export interface DurableObjectStub {
    fetch(url: string, init?: RequestInit): Promise<Response>;
  }
  export interface DurableObjectNamespace {
    getByName(name: string): DurableObjectStub;
  }
  export abstract class DurableObject<E = unknown> {
    protected ctx: DurableObjectState;
    protected env: E;
    constructor(ctx: DurableObjectState, env: E);
  }
}
