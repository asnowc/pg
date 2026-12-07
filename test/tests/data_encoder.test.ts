import { expect, test } from "vitest";
import { getJsDataEncoder, JS_DATA_ENCODER_V1, PgOid } from "@asla/pg";
import type {
  JsDataFixedLengthEncoder,
  JsDataVariableLengthEncoder,
  WritableBuffer,
} from "@/interface/js_data_encoder.ts";

function createWriter(buffer: Uint8Array, offset = 0, end = buffer.byteLength): WritableBuffer {
  return {
    buffer,
    view: new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    writeOffset: offset,
    get writableLength() {
      return end - this.writeOffset;
    },
  };
}
function createEncoder(value: unknown) {
  const dataEncoder = getJsDataEncoder(JS_DATA_ENCODER_V1, value);
  const oid = dataEncoder.oid;
  let byteLength: number;
  let encoder: JsDataFixedLengthEncoder | ReturnType<JsDataVariableLengthEncoder<any>["startEncode"]>;
  if ("byteLength" in dataEncoder) {
    byteLength = dataEncoder.byteLength;
    encoder = dataEncoder;
  } else {
    const target = dataEncoder.startEncode(value);
    byteLength = target.byteLength;
    encoder = target;
  }
  return { oid, byteLength, encoder };
}
function encode(value: unknown) {
  const { byteLength, encoder, oid } = createEncoder(value);
  const testOffset = 2;
  const buffer = new Uint8Array(testOffset + byteLength + 2).fill(0xaa);

  const writer = createWriter(buffer, testOffset, testOffset + byteLength);
  encoder.encodeInto(writer, value);
  expect(writer.writeOffset).toBe(testOffset + byteLength);
  expect(buffer.subarray(0, testOffset).toHex()).toBe("aaaa");
  expect(buffer.subarray(testOffset + byteLength).toHex()).toBe("aaaa");
  return { data: buffer.subarray(testOffset, testOffset + byteLength), oid };
}

test("字符串按 UTF-8 字节长度原地编码", () => {
  const { data, oid } = encode("中文");
  expect(oid).toBe(PgOid.TEXT);
  expect(data.toHex()).toBe("e4b8ade69687");
});

test("整数和小数选择对应 OID 与二进制宽度", () => {
  const integer = encode(42);
  expect(integer.oid).toBe(PgOid.INT4);
  expect(integer.data.byteLength).toBe(4);
  expect(new DataView(integer.data.buffer, integer.data.byteOffset).getInt32(0)).toBe(42);

  const float = encode(1.5);
  expect(float.oid).toBe(PgOid.FLOAT8);
  expect(float.data.byteLength).toBe(8);
  expect(new DataView(float.data.buffer, float.data.byteOffset).getFloat64(0)).toBe(1.5);
});

test("布尔值和字节数组写入指定偏移", () => {
  expect(encode(false)).toEqual({ data: Uint8Array.of(0), oid: PgOid.BOOL });
  expect(encode(Uint8Array.of(0, 255, 128))).toEqual({
    data: Uint8Array.of(0, 255, 128),
    oid: PgOid.BYTEA,
  });
});

test("字符串目标缓冲区不足时保留完整字符并继续编码", () => {
  const encodeResult = createEncoder("中文");
  expect(encodeResult.byteLength).toBe(6);
  const first = createWriter(new Uint8Array(7).fill(0xaa), 1, 6);
  expect(encodeResult.encoder.encodeInto(first)).toBe(true);
  expect(first.writeOffset).toBe(4);
  expect(first.buffer.subarray(1, 4).toHex()).toBe("e4b8ad");
  expect(first.buffer.subarray(4).toHex()).toBe("aaaaaa");
  expect(first.buffer[0]).toBe(0xaa);
  const second = createWriter(new Uint8Array(3));
  expect(encodeResult.encoder.encodeInto(second)).toBe(false);
  expect(second.writeOffset).toBe(3);
  expect(second.buffer.toHex()).toBe("e69687");
});
