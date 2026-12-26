import { PgSession } from "@/protocol.ts";
import { PgConnection } from "@/class/PgConnection.ts";

/**
 * 原生连接池配置。调用方提供已认证的独立连接。
 * @public
 * @since 0.3.0
 */
export interface CreatePoolOptions {
  /**
   * 每次调用返回一条新建且已认证的连接。连接池接管该连接，原句柄不再可用。
   */
  create: () => Promise<PgConnection>;
  /**
   * 最大连接数（含正在创建的连接），默认 3。必须是非负安全整数；0 不主动建连。
   */
  maxConnections?: number;
  /**
   * 池级 query 加入繁忙连接时采用的流水线深度，默认 0。
   * 必须是非负安全整数或 Infinity；0 和 1 均不主动复用繁忙连接。
   * PostgreSQL 仍顺序执行查询；borrow() 借出的连接保持独占。
   */
  defaultMaxPipeline?: number;
  /**
   * 空闲回收时间，单位为毫秒，须为非负有限数；默认 0（不回收）。
   */
  idleTimeout?: number;
}

export function checkOptions(options: CreatePoolOptions) {
  if (
    options.maxConnections !== undefined &&
    (!Number.isSafeInteger(options.maxConnections) || options.maxConnections < 0)
  ) {
    throw new RangeError("maxConnections must be a non-negative safe integer");
  }
  if (
    options.defaultMaxPipeline !== undefined &&
    options.defaultMaxPipeline !== Infinity &&
    (!Number.isSafeInteger(options.defaultMaxPipeline) || options.defaultMaxPipeline < 0)
  ) {
    throw new RangeError("defaultMaxPipeline must be a non-negative safe integer or Infinity");
  }

  if (options.idleTimeout !== undefined && (!Number.isFinite(options.idleTimeout) || options.idleTimeout < 0)) {
    throw new RangeError("idleTimeout must be a finite, non-negative duration in milliseconds");
  }
}

export class TimeoutChecker {
  constructor(
    private onCheck: (idleTimeout: number) => boolean,
    idleTimeout: number,
  ) {
    this.idleTimeout = idleTimeout;
  }
  /** 空闲回收时间（毫秒） */
  idleTimeout: number;
  #timer?: NodeJS.Timeout;
  setTimeIfNoSet() {
    if (this.#timer || this.idleTimeout <= 0) return;
    this.setTimeout();
  }

  private setTimeout() {
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (this.onCheck(this.idleTimeout)) this.setTimeout();
    }, this.idleTimeout);
  }
  clearTimer() {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }
}

export function checkTimeout(map: Set<PgSession>, idle: Map<PgSession, number>, timeout: number) {
  const now = Date.now();
  for (const [item, times] of idle) {
    if (now - times > timeout) {
      idle.delete(item);
      map.delete(item);
      closeByteStream(item);
    }
  }
}

export function closeByteStream(session: PgSession) {
  session.close().catch(() => {});
}

export function shiftSet<T>(set: Iterable<T>, target: { delete(value: T): boolean }): T {
  for (const element of set) {
    target.delete(element);
    return element;
  }
  throw new Error("Cannot take an idle connection: the collection is empty");
}

export function getMinQueryNumberSession(pool: Set<PgSession>, maxPipeline: number) {
  let minSession: PgSession | undefined;
  for (const session of pool) {
    if (session.pendingQueyNumber > maxPipeline) continue;
    if (!minSession || session.pendingQueyNumber < minSession.pendingQueyNumber) {
      minSession = session;
    }
  }
  return minSession;
}

export function prepareConnection(size: number, create: () => Promise<void>) {
  const promises: Promise<void>[] = new Array(size);
  for (let i = 0; i < size; i++) {
    promises[i] = create();
  }
  return Promise.all(promises);
}
