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
        const error = cause instanceof Error ? cause : new Error("PostgreSQL query write failed", { cause });
        this.readQueue.fail(error);
        this.destroy(error);
      },
    );
    this.queryWriter = new QueryWriteQueue(bufferWriterQueue, this.readQueue);
    const parser = new MessageParsers(config.maxMessageSize ?? DEFAULT_MAX_MESSAGE_SIZE);
    this.readQueue.init(parser, this.queryWriter);

    stream.listenOnError((err) => {
      if (this.closed) {
        //这里可能是 this.destroy() 被调用导致 write error
        this.readQueue.fail(err);
      } else {
        this.destroy(err);
      }
      this.emit("close");
    });
    stream.startReadLoop(
      (buffer) => parser.next(buffer),
      () => {
        if (this.readQueue.head) {
          this.readQueue.fail(
            new UnexpectedEOFError("The EOF has been reached but the read queue has not been fully processed"),
          );
        }
        if (!this.closed) {
          this.destroy(new UnexpectedEOFError("The EOF has been reached but the client has not called close"));
        }
        this.emit("close");
      },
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

  #closedInfo?: Promise<void> | true;
  get closed(): boolean {
    return !!this.#closedInfo;
  }
  async close(): Promise<void> {
    if (!this.#closedInfo) {
      this.#closedInfo = this.queryWriter.terminate();
    }
    await this.#closedInfo;
  }

  destroy(error?: Error): void {
    this.#closedInfo = true;
    if (error) {
      this.emit("error", error);
    } else {
      error = new SessionDestroyedError();
    }
    this.readQueue.fail(error);
    this.stream.destroy();
  }
}

export interface PgSession {
  on(event: "error", callback: () => void): void;
  on(event: "close", callback: () => void): void;
  on(event: "idle", callback: () => void): void;
  on(event: string, callback: Listener): void;

  off(event: "error", callback: Listener): void;
  off(event: "close", callback: Listener): void;
  off(event: "idle", callback: Listener): void;
  off(event: string, callback: Listener): void;

  emit(event: "error", error: unknown): boolean;
  emit(event: "close"): boolean;
  emit(event: "idle"): boolean;
  emit(event: string, ...args: unknown[]): boolean;
}
