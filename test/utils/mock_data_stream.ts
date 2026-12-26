import { DataStream } from "@internal/DataStream.ts";
import { ReadableBuffer, ReadBuffer } from "@internal/ReadBuffer.ts";
import { WriteBuffer } from "@internal/WriterBuffer.ts";
import { BackendMessageCode, PgTransactionStatus } from "@/protocol/const.ts";

function backendMessage(code: BackendMessageCode, body = new Uint8Array()) {
  const frame = new Uint8Array(5 + body.byteLength);
  frame[0] = code;
  new DataView(frame.buffer).setUint32(1, 4 + body.byteLength);
  frame.set(body, 5);
  return frame;
}

export function encodeParseComplete() {
  return backendMessage(BackendMessageCode.ParseComplete);
}

export function encodeBindComplete() {
  return backendMessage(BackendMessageCode.BindComplete);
}

export function encodeRowDescription() {
  return backendMessage(BackendMessageCode.RowDescription, new Uint8Array(2));
}

export function encodeDataRow() {
  return backendMessage(BackendMessageCode.DataRow, new Uint8Array(2));
}

export function encodeCommandComplete(commandTag: string) {
  return backendMessage(BackendMessageCode.CommandComplete, new TextEncoder().encode(commandTag + "\0"));
}

export function encodeReadyForQuery(status: PgTransactionStatus = PgTransactionStatus.Idle) {
  return backendMessage(BackendMessageCode.ReadyForQuery, new Uint8Array([status]));
}

export class MockDataStream extends WriteBuffer implements DataStream {
  constructor(options: { onWriteData?: (data: Uint8Array) => number; autoEnd?: boolean } = {}) {
    const { onWriteData = (data) => data.byteLength, autoEnd = true } = options;
    super(async (data) => {
      if (this.#connectErrored) throw this.#connectErrored;
      if (this.#clientWriteClosed) throw new Error("MockDataStream is closed");
      return onWriteData(data);
    }, 4 * 1024);
    this.#autoEnd = autoEnd;
    this.#readBuffer = new ReadBuffer(new Uint8Array(4 * 1024));
  }
  #autoEnd: boolean;
  readonly #readBuffer: ReadBuffer;
  #clientOnData?: (buffer: ReadableBuffer) => boolean | undefined | void;
  #clientOnEnd?: () => void;

  /** @override */
  startReadLoop(
    onData: (buffer: ReadableBuffer) => boolean | undefined | void,
    onEnd: () => void,
    onError: (error: unknown) => void,
  ): void {
    this.#clientOnData = onData;
    this.#clientOnEnd = onEnd;
    this.#onError = onError;
    this.#checkClientOnData();
  }
  #checkClientOnData() {
    if (!this.#clientOnData) return;

    const onData = this.#clientOnData;
    const reader = this.#readBuffer;
    const buffer = reader.buffer;
    for (let chunk of this.#serverData) {
      let freeSpace = buffer.byteLength - reader.readableEnd;
      while (chunk.byteLength > freeSpace) {
        buffer.set(chunk.subarray(0, freeSpace), reader.readableEnd);
        reader.readableEnd = buffer.byteLength;
        chunk = chunk.subarray(freeSpace);

        onData(reader);
        reader.compact();

        freeSpace = buffer.byteLength - reader.readableEnd;
      }
      reader.buffer.set(chunk, reader.readableEnd);
      reader.readableEnd += chunk.byteLength;
    }
    this.#serverData = [];
    if (reader.readableLength) {
      onData(reader);
      reader.compact();
    }
    if (this.#serverWriteClosed) {
      this.#clientOnEnd?.();
      this.#clearListeners();
    }
  }
  #clientWriteClosed: boolean = false;
  async closeWrite(): Promise<void> {
    this.#clientWriteClosed = true;
    if (this.#autoEnd) this.serverCloseWrite();
  }

  /** @override */
  destroy(): void {
    this.mockStreamError(new Error("MockDataStream destroyed"));
  }
  #connectErrored?: Error;
  mockStreamError(error: Error): void {
    this.#connectErrored = error;
    this.#serverWriteClosed = true;
    this.#clientWriteClosed = true;
    this.#onError?.(error);
    this.#clearListeners();
  }
  #clearListeners() {
    this.#clientOnData = undefined;
    this.#clientOnEnd = undefined;
    this.#onError = undefined;
  }
  #onError?: (error: Error) => void;

  #serverData: Uint8Array[] = [];
  serverPushData(...data: Uint8Array[]) {
    if (this.#serverWriteClosed) return;
    this.#serverData.push(...data);
    this.#checkClientOnData();
  }
  #serverWriteClosed: boolean = false;
  serverCloseWrite() {
    this.#serverWriteClosed = true;
    this.#checkClientOnData();
  }
}

export class MockPgMessageDataStream extends MockDataStream {
  constructor() {
    super();
  }
  mockCompletedQuery(ready?: boolean) {
    const data = [
      encodeParseComplete(),
      encodeBindComplete(),
      encodeRowDescription(),
      encodeCommandComplete("SELECT 0"),
    ];
    if (ready) data.push(encodeReadyForQuery());
    this.serverPushData(...data);
  }
  mockReadyForQuery() {
    this.serverPushData(encodeReadyForQuery());
  }
}
