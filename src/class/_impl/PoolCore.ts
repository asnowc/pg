import { PgSession } from "@/protocol.ts";
import { CountLinkList, eachLink, LinkList } from "@/internal/LinkList.ts";

export class PoolCore {
  constructor(
    private createConnection: () => Promise<PgSession>,
    /** 创建连接失败时的重试次数 */
    private createRetry: number = 0,
    private onSessionIdle: (session: PgSession) => void,
    private clearTimer: () => void,
  ) {
    this.createConnection = createConnection;
    this.createRetry = createRetry;
  }

  readonly pool = new Set<PgSession>();
  /**
   * 空闲的连接，未被借用
   */
  readonly idle = new Map<PgSession, number>(); // 空闲的连接
  /**
   * 正在执行池级 pipeline 查询的连接
   */
  readonly pipeline = new Set<PgSession>();

  /** 等待队列，存放等待获取连接的请求 */
  readonly #waitQueue = new CountLinkList<WaitQueueItem>();
  get queueLength() {
    return this.#waitQueue.length;
  }
  shiftWaitQueue() {
    return this.#waitQueue.shift();
  }
  get waitQueueHead() {
    return this.#waitQueue.head;
  }
  pushWaitQueue(item: WaitQueueItem) {
    this.#waitQueue.push(item);
  }
  clearWaitQueue() {
    this.#waitQueue.clear();
  }

  private get usedConnectionSlots() {
    return this.pool.size + this.connectingCount;
  }

  connectingCount = 0;
  async create(): Promise<void> {
    let session: PgSession;
    this.connectingCount++;
    try {
      session = await this.createConnection();
      this.connectingCount--;
      this.createRetry = 0;
      if (this.#closed === true) return void session.destroy(); // destroyed
    } catch (e) {
      this.connectingCount--;
      if (this.#closed) {
        this.createRetry = 0;
        if (this.#closed === true) return; // destroyed

        if (this.pool.size === 0 && this.connectingCount === 0) {
          clearWaitQueue(this.#waitQueue, e instanceof Error ? e : new Error(String(e)));
          this.#setClosed(this.#closed);
        }
        return;
      }
      if (++this.createRetry < this.createRetry) return this.create();

      this.createRetry = 0;
      clearWaitQueue(this.#waitQueue, e instanceof Error ? e : new Error(String(e)));
      return;
    }

    const onIdle = () => {
      if (this.pipeline.delete(session)) this.onSessionIdle(session);
    };
    const onClose = () => {
      session.off("idle", onIdle);
      session.off("close", onClose);
      if (this.pool.delete(session)) {
        this.idle.delete(session);
        this.pipeline.delete(session);
      }
      if (typeof this.#closed === "object" && this.usedConnectionSlots === 0) {
        if (this.#waitQueue.head) clearWaitQueue(this.#waitQueue, new Error("Pool is closed"));
        this.#setClosed(this.#closed);
      }
    };
    session.on("close", onClose);
    session.on("idle", onIdle);
    this.pool.add(session);
    this.onSessionIdle(session);
  }

  #closed?: true | PromiseWithResolvers<void>;
  #setClosed(resolvers: PromiseWithResolvers<void>) {
    resolvers.resolve();
    this.#closed = true;
  }
  /**  如果连接池已开始关闭或已关闭，返回 true。否则返回 false。  */
  get ended(): boolean {
    return !!this.#closed;
  }
  get closed(): boolean {
    return this.#closed === true;
  }
  async close(): Promise<void> {
    if (this.#closed === true) return;
    if (this.#closed) return this.#closed.promise;
    const resolvers = Promise.withResolvers<void>();
    this.#closed = resolvers;
    this.clearTimer();

    if (!this.#waitQueue.head) await closeIdleAndPipeline(this.idle.keys(), this.pipeline);
    if (this.usedConnectionSlots === 0) this.#setClosed(resolvers);
    else return this.#closed.promise;
  }
  destroy(): void {
    if (this.#closed === true) return;
    else if (this.#closed) this.#setClosed(this.#closed);
    this.clearTimer();
    const error = new Error("Pool is destroyed");
    clearWaitQueue(this.#waitQueue, error);
    for (const session of this.pool) {
      session.destroy(error);
    }
    this.pipeline.clear();
    this.idle.clear();
    this.pool.clear();
  }
}

function closeIdleAndPipeline(idle: Iterable<PgSession>, pipeline: Iterable<PgSession>) {
  const promises: Promise<void>[] = [];
  for (const item of idle) promises.push(item.close().catch(() => item.destroy()));
  for (const item of pipeline) promises.push(item.close().catch(() => item.destroy()));
  return Promise.all(promises);
}
function clearWaitQueue(queue: LinkList<WaitQueueItem>, error: Error) {
  for (const item of eachLink(queue.head)) {
    item.reject(error);
  }
  queue.clear();
}
export type WaitQueueItem = {
  /**
   * undefined: lock
   * 1: pipeline
   * 2: 同步使用，用完立即释放
   */
  type?: 1 | 2;
  pipeline?: number;
  resolve(session: PgSession): void;
  reject(reason: unknown): void;
};
