import { PgOid, JsDataEncodeDefined } from "@asla/pg";
import { stringEncoder } from "./base.ts";

function stringify(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError("Cannot encode a jsonb parameter: JSON.stringify returned undefined");
  return json;
}

export const jsonbEncoder: JsDataEncodeDefined = {
  oid: PgOid.JSONB,
  encodeToText(value) {
    return `${stringEncoder.encodeToText(stringify(value))}::jsonb`;
  },
  startEncode(value) {
    const encoder = stringEncoder.startEncode(stringify(value));
    let writeVersion = true;
    return {
      byteLength: encoder.byteLength + 1,
      encodeInto(writer) {
        if (writeVersion) {
          if (writer.writableLength === 0) return true;
          writer.buffer[writer.writeOffset++] = 1;
          writeVersion = false;
        }
        return encoder.encodeInto(writer);
      },
    };
  },
};
