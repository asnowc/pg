import { Duplex } from "node:stream";
import type { DataStream } from "@/internal/DataStream.ts";
import { type ReadableBuffer, ReadBuffer } from "@/internal/ReadBuffer.ts";
import { WriteBuffer } from "@/internal/WriterBuffer.ts";

export class DuplexBufferStream extends WriteBuffer implements DataStream {
  constructor(
    private duplex: Duplex,
    options: { readBufferSize?: number; writeBufferSize?: number } = {},
  ) {
    super(
      (data) => {
        return new Promise<number>((resolve, reject) => {
          this.duplex.write(data, (err) => (err ? reject(err) : resolve(data.byteLength)));
        });
      },
      options.writeBufferSize ?? 16 * 1024,
    );
    this.reader = new ReadBuffer(new Uint8Array(options.readBufferSize ?? 16 * 1024));
    this.duplex.on("error", (err) => {
      if (!this.onError) return;
      const onError = this.onError;
      this.clearListeners();
      onError(err);
    });
    this.duplex.on("end", () => {
      if (!this.onEnd) return;
      const onEnd = this.onEnd;
      this.clearListeners();
      onEnd();
    });
  }
  private readonly reader: ReadBuffer;

  private onDataNotice: (buffer: ReadableBuffer) => boolean | void = noListener;
  private onEnd?: () => void;
  private onError?: (error: unknown) => void;

  private rest?: Uint8Array;
  startReadLoop(
    onData: (buffer: ReadableBuffer) => boolean | void,
    onEnd: () => void,
    onError: (error: unknown) => void,
  ): void {
    if (this.onDataNotice != noListener) {
      throw new Error("Read loop already started");
    }
    if (!this.duplex.readable) {
      if (this.duplex.readableEnded) {
        onEnd();
        return;
      }
      onError(this.duplex.errored);
      return;
    }
    this.onDataNotice = onData;
    this.onEnd = onEnd;
    this.onError = onError;

    const rest = this.rest;
    if (rest) {
      this.rest = undefined;
      if (this.onData(rest)) return;
    }
    this.duplex.on("data", this.onData);
  }

  /**
   * 如果返回 true ，表示暂停处理数据；如果返回 false ，表示继续处理数据。
   */
  private onData = (chunk: Uint8Array): boolean => {
    try {
      return this.handleDecodeData(chunk);
    } catch (error) {
      this.onError?.(error);
      this.clearListeners();
      return true;
    }
  };
  private handleDecodeData(chunk: Uint8Array): boolean {
    const reader = this.reader;
    while (chunk.byteLength) {
      reader.compact();
      const length = reader.pushReadBufferData(chunk);
      chunk = chunk.subarray(length);

      let shouldStop = false;
      while (true) {
        const readableLength = reader.readableLength;
        if (this.onDataNotice(reader)) {
          shouldStop = true;
          break;
        }
        if (reader.readableLength === readableLength) break;
      }
      if (shouldStop) {
        if (chunk.byteLength) {
          this.rest = chunk;
        }
        this.clearListeners();
        return true;
      }
    }
    return false;
  }
  private clearListeners(): void {
    this.onEnd = undefined;
    this.onError = undefined;
    this.duplex.off("data", this.onData);
    this.onDataNotice = noListener;
  }

  async closeWrite(): Promise<void> {
    await this.flush();
    await new Promise<void>((resolve, reject) => {
      this.duplex.end((err: unknown) => {
        err ? reject(err) : resolve();
      });
    });
  }
  destroy(): void {
    this.duplex.destroy();
  }
}
function noListener(): never {
  throw new Error("Internal Error: No listener provided");
}
