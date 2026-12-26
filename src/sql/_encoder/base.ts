import { calcCStringByteLength } from "@internal/string.ts";
import { JsDataEncodeDefined, JsDataEncoderFactory, WritableBuffer, PgOid } from "@asla/pg";

const textEncoder = new TextEncoder();
function encodeText(text: string) {
  return "'" + text.replaceAll("'", "''") + "'";
}
export const stringEncoder: JsDataEncoderFactory<string> = {
  oid: PgOid.TEXT,
  encodeToText: encodeText,
  startEncode(value) {
    let byteLength = calcCStringByteLength(value);
    return {
      byteLength,
      encodeInto(writer) {
        const target = writer.buffer.subarray(writer.writeOffset, writer.writeOffset + writer.writableLength);
        const { read, written } = textEncoder.encodeInto(value, target);
        writer.writeOffset += written;
        byteLength -= written;
        value = value.substring(read);
        return byteLength > 0;
      },
    };
  },
};
export const int32Encoder: JsDataEncodeDefined<number> = {
  oid: PgOid.INT4,
  encodeToText: String,
  byteLength: 4,
  encodeInto(writer, value) {
    (writer.view.setInt32(writer.writeOffset, value), (writer.writeOffset += 4));
  },
};
export const int64Encoder: JsDataEncodeDefined<bigint> = {
  oid: PgOid.INT8,
  encodeToText: String,
  byteLength: 8,
  encodeInto(writer, value) {
    (writer.view.setBigInt64(writer.writeOffset, value), (writer.writeOffset += 8));
  },
};
export const f64Encoder: JsDataEncodeDefined<number> = {
  oid: PgOid.FLOAT8,
  encodeToText: String,
  byteLength: 8,
  encodeInto(writer, value) {
    (writer.view.setFloat64(writer.writeOffset, value), (writer.writeOffset += 8));
  },
};
export const booleanEncoder: JsDataEncodeDefined<boolean> = {
  oid: PgOid.BOOL,
  encodeToText: (value) => (value ? "true" : "false"),
  byteLength: 1,
  encodeInto(writer, value) {
    writer.buffer[writer.writeOffset++] = value ? 1 : 0;
  },
};
export const bytesEncoder: JsDataEncodeDefined<Uint8Array> = {
  oid: PgOid.BYTEA,
  encodeToText: (value) => `\\x${value.toHex()}`,
  startEncode(value) {
    return {
      byteLength: value.byteLength,
      encodeInto(writer: WritableBuffer) {
        const byteLength = Math.min(value.byteLength, writer.writableLength);
        writer.buffer.set(value.subarray(0, byteLength), writer.writeOffset);
        writer.writeOffset += byteLength;
        value = value.subarray(byteLength);
        return value.byteLength > 0;
      },
    };
  },
};
