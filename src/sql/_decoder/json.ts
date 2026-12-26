import type { PgColumnDataDecoder, PgColumnDecoder } from "@asla/pg";
import { text } from "./text.ts";

export const json = (() => {
  const decoder = text();
  return {
    decodeText: (value) => JSON.parse(value),
    decodeBinary(reader, remainingByteLength) {
      const value = decoder.decodeBinary(reader, remainingByteLength);
      return value === undefined ? undefined : JSON.parse(value);
    },
  };
}) satisfies PgColumnDecoder;

export const jsonb: PgColumnDecoder = () => {
  let decoder: PgColumnDataDecoder<string> | undefined;
  return {
    decodeText: (value) => JSON.parse(value),
    decodeBinary(reader, remainingByteLength) {
      if (!decoder) {
        if (reader.readableLength < 1) return undefined;
        const version = reader.buffer[reader.readableStart];
        if (version !== 1)
          throw new RangeError(`Unsupported PostgreSQL jsonb binary version ${version}; expected version 1`);
        reader.readableStart++;
        remainingByteLength--;
        decoder = text();
      }
      const value = decoder.decodeBinary(reader, remainingByteLength);
      if (value === undefined) return undefined;
      const result = JSON.parse(value);
      decoder = undefined;
      return result;
    },
  };
};
