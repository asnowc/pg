import type { DataStream } from "@internal/DataStream.ts";
import { InternalError } from "@internal/error.ts";
import { type ReadableBuffer, ReadBuffer } from "@internal/ReadBuffer.ts";
import { WriteBuffer } from "@internal/WriterBuffer.ts";
import type { NetConn } from "@/interface/Connection.ts";

export function isNetConn(input: object): input is NetConn {
  const target = input as NetConn;
  return (
    typeof target.read === "function" &&
    typeof target.write === "function" &&
    typeof target.close === "function" &&
    typeof target.closeWrite === "function"
  );
}

export class NetConnBufferStream extends WriteBuffer implements DataStream {
  constructor(
    private conn: NetConn,
    options: { readBufferSize?: number; writeBufferSize?: number } = {},
  ) {
    super((data) => this.conn.write(data), options.writeBufferSize ?? 16 * 1024);
    this.reader = new ReadBuffer(new Uint8Array(options.readBufferSize ?? 16 * 1024));
  }
  private readonly reader: ReadBuffer;

  startReadLoop(
    onData: (buffer: ReadableBuffer) => boolean | void,
    onEnd: () => void,
    onError: (error: unknown) => void,
  ) {
    this.#startReadLoop(onData, onEnd).catch(onError);
    return;
  }
  async #startReadLoop(onData: (buffer: ReadableBuffer) => boolean | void, onEnd: () => void) {
    const reader = this.reader;
    let isEnd: boolean | void | undefined;
    let size: number | null;
    do {
      reader.compact();
      const chunk = reader.buffer.subarray(reader.readableEnd);
      if (chunk.byteLength === 0) {
        throw new InternalError("The receive buffer is full, but the message parser did not consume any bytes");
      }
      size = await this.conn.read(chunk);
      if (size === null) return onEnd();
      if (size === 0) continue;

      reader.readableEnd += size;
      isEnd = onData(reader);
    } while (!isEnd);
  }

  async closeWrite(): Promise<void> {
    await this.flush();
    await this.conn.closeWrite();
  }
  private destroyed = false;
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.conn.close();
    } catch {
      // The socket may already be closed after EOF.
    }
  }
}
