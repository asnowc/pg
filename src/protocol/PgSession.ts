import { QueryReadQueue } from "./MessageReadQueue.ts";
import { QueryWriteQueue } from "./MessageWriteQueue.ts";
import { AuthenticationResult } from "./auth.ts";
import { MessageParsers } from "./parsers/MessageParser.ts";
import type { DataStream } from "@/internal/DataStream.ts";
import { EventEmitter, Listener } from "@/internal/EventEmitter.ts";
import { SessionDestroyedError, UnexpectedEOFError } from "@/internal/error.ts";
import { BufferWriterQueue } from "@/internal/BufferWriterQueue.ts";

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
            new UnexpectedEOFError("The EOF has been reached but the read queue has not been fully processed"),
          );
        }
        if (!this.#closedInfo) {
          this.destroy(new UnexpectedEOFError("The EOF has been reached but the client has not called close"));
          return;
        } else if (this.#closedInfo instanceof Promise) {
          this.#closedInfo = new Error("The session has been closed");
          this.emit("close");
          return;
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
  get transactionStatus() {
    return this.readQueue.transactionStatus;
  }

  readonly queryWriter: QueryWriteQueue;
  private readonly readQueue = new QueryReadQueue(() => this.emit("idle"));

  #closedInfo?: Promise<void> | Error;
  get ended(): boolean {
    return !!this.#closedInfo;
  }
  get closed(): boolean {
    return this.#closedInfo instanceof Error;
  }

  async close(): Promise<void> {
    if (!this.#closedInfo) {
      this.#closedInfo = this.queryWriter.terminate();
    }
    await this.#closedInfo;
  }

  destroy(error?: unknown): void {
    if (this.#closedInfo instanceof Error) {
      return;
    }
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
