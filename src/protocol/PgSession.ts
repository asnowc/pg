import { QueryReadQueue } from "./MessageReadQueue.ts";
import { QueryWriteQueue } from "./MessageWriteQueue.ts";
import { AuthenticationResult } from "./auth.ts";
import { MessageParsers } from "./parsers/MessageParser.ts";
import type { DataStream } from "@internal/DataStream.ts";
import { EventEmitter, Listener } from "@internal/EventEmitter.ts";
import { SessionDestroyedError, UnexpectedEOFError } from "@internal/error.ts";
import { BufferWriterQueue } from "@internal/BufferWriterQueue.ts";
import { PgTransactionStatus } from "./const.ts";

const DEFAULT_MAX_MESSAGE_SIZE = 16 * 1024 * 1024;

export class PgSession extends EventEmitter {
  constructor(config: { stream: DataStream; authResult: AuthenticationResult; maxMessageSize?: number }) {
    super();
    const { stream } = config;
    this.stream = stream;
    const backendKey = config.authResult.backendKey;
    this.processId = backendKey?.processId ?? null;
    this.secretKey = backendKey?.secretKey ?? null;

    const bufferWriterQueue = new BufferWriterQueue(
      stream,
      () => stream.closeWrite(),
      (cause: unknown) => {
        if (this.#closedInfo instanceof Error) {
          // 这里可能是因为连接已被销毁，但是继续写入 queryWriter 导致数据写入错误
          this.readQueue.fail(this.#closedInfo);
        } else if (this.#closedInfo) {
          // 正在关闭，可能是在 closeWrite() 之后继续写入
          this.readQueue.fail(cause instanceof Error ? cause : new Error(String(cause)));
          this.#closedInfo.promise.catch((e) => this.destroy(e)); // 关闭失败，则销毁连接
        } else this.destroy(cause);
      },
    );
    this.queryWriter = new QueryWriteQueue(bufferWriterQueue, this.readQueue);
    const parser = new MessageParsers(config.maxMessageSize ?? DEFAULT_MAX_MESSAGE_SIZE);
    this.readQueue.init(parser, this.queryWriter);

    stream.startReadLoop(
      (buffer) => parser.next(buffer),
      () => {
        if (this.readQueue.head) {
          this.readQueue.fail(
            new UnexpectedEOFError("PostgreSQL closed the connection with query responses still pending"),
          );
        }
        if (this.#closedInfo === undefined) {
          this.destroy(new UnexpectedEOFError("PostgreSQL closed the connection before the client requested shutdown"));
          return;
        } else if (this.#closedInfo instanceof Error) return;
        else {
          const error = new Error("The PostgreSQL session is already closed");
          this.#closedInfo.resolve();
          this.#closedInfo = error;
          this.emit("close");
        }
      },
      (err) => this.destroy(err),
    );
  }
  readonly stream: DataStream;
  readonly processId: number | null;
  readonly secretKey: number | null;

  get parameters(): Readonly<Record<string, string>> {
    return this.readQueue.parameters;
  }
  get pendingQueyNumber(): number {
    return this.readQueue.pendingQueyNumber;
  }
  get sessionError(): Error | undefined {
    return this.readQueue.error;
  }
  get autoSyncOnError(): boolean {
    return this.readQueue.autoSyncOnError;
  }
  set autoSyncOnError(value: boolean) {
    this.readQueue.autoSyncOnError = value;
  }

  readonly queryWriter: QueryWriteQueue;
  private readonly readQueue = new QueryReadQueue(() => {
    this.emit("idle");
  });

  #closedInfo?: PromiseWithResolvers<void> | Error;
  get ended(): boolean {
    return !!this.#closedInfo;
  }
  get closed(): boolean {
    return this.#closedInfo instanceof Error;
  }

  async close(): Promise<void> {
    if (this.#closedInfo instanceof Error) return;
    else if (!this.#closedInfo) {
      const resolvers = Promise.withResolvers<void>();
      this.#closedInfo = resolvers;
      this.queryWriter.terminate().catch((e) => this.destroy(e));
    }
    return this.#closedInfo.promise;
  }

  destroy(error?: unknown): void {
    const closedInfo = this.#closedInfo;
    if (closedInfo instanceof Error) return;
    if (closedInfo) closedInfo.reject(error);
    this.#closedInfo = new SessionDestroyedError(error);
    this.stream.destroy();
    this.readQueue.fail(error instanceof Error ? error : this.#closedInfo);
    this.emit("close", error);
  }
}

export interface PgSession {
  on(event: "close", callback: (error?: Error) => void): void;
  on(event: "idle", callback: () => void): void;
  on(event: string, callback: Listener): void;

  off(event: "close", callback: Listener): void;
  off(event: "idle", callback: Listener): void;
  off(event: string, callback: Listener): void;

  emit(event: "close", error?: Error): boolean;
  emit(event: "idle"): boolean;
  emit(event: string, ...args: unknown[]): boolean;
}
