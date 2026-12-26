import type { DataStream } from "@internal/DataStream.ts";
import { type ReadableBuffer, ReadBuffer } from "@internal/ReadBuffer.ts";
import { WriteBuffer } from "@internal/WriterBuffer.ts";
import { NodeDuplex } from "@/interface/Connection.ts";

export class DuplexBufferStream extends WriteBuffer implements DataStream {
  constructor(
    private duplex: NodeDuplex,
    options: { readBufferSize?: number; writeBufferSize?: number } = {},
  ) {
    super(
      (data) => {
        return new Promise<number>((resolve, reject) => {
          if (this.writeClosed) {
            reject(new Error("Cannot write to a closed stream"));
            return;
          }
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
  private writeClosed = false;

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
      throw new Error("Cannot start a second read loop on this PostgreSQL transport");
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
    this.writeClosed = true;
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
// 与运行时解耦，不用 instanceof 判断
export function isNodeDuplex(input: object): input is NodeDuplex;
export function isNodeDuplex(input: object): input is NodeDuplex {
  const target = input as NodeDuplex;
  return (
    typeof target.on === "function" &&
    typeof target.write === "function" &&
    typeof target.end === "function" &&
    typeof target.destroy === "function"
  );
}
function noListener(): never {
  throw new Error("PostgreSQL transport received data without an active read listener");
}
