import { NullByteError } from "./error.ts";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function calcUTF16ByteLength(str: string): number {
  if (!str) return 0;
  let utf8Len = 0;
  let code: number;
  let i = 0;
  const max = str.length;
  while (i < max) {
    code = str.codePointAt(i)!;
    if (code < 0x80) utf8Len++;
    else if (code < 0x8_00) utf8Len += 2;
    else if (code < 0x10000) utf8Len += 3;
    else if (code < 0x200000) utf8Len += 4;
    else if (code < 0x4000000) utf8Len += 5;
    else utf8Len += 6;

    if (code > 0xffff) i += 2;
    else i++;
  }

  return utf8Len;
}
/**
 * Calculates the byte length of a UTF-16 string when encoded as UTF-8.
 * Throws an error if the string contains NUL bytes.
 */
export function calcCStringByteLength(str: string): number {
  if (!str) return 0;
  let utf8Len = 0;
  let code: number;
  let i = 0;
  const max = str.length;
  while (i < max) {
    code = str.codePointAt(i)!;
    if (code === 0) throw new NullByteError();
    else if (code < 0x80) utf8Len++;
    else if (code < 0x8_00) utf8Len += 2;
    else if (code < 0x10000) utf8Len += 3;
    else if (code < 0x200000) utf8Len += 4;
    else if (code < 0x4000000) utf8Len += 5;
    else utf8Len += 6;

    if (code > 0xffff) i += 2;
    else i++;
  }

  return utf8Len;
}
export function encodeUTF16StringInto(value: string, output: Uint8Array): number {
  const result = textEncoder.encodeInto(value, output);
  if (result.read !== value.length) throw new RangeError("Not enough buffer space to encode the complete UTF-8 text");
  return result.written;
}
export function decodeUTF16String(data: Uint8Array) {
  return textDecoder.decode(data);
}
export function findCStringTerminator(data: Uint8Array, offset: number = 0): number {
  const end = data.indexOf(0, offset);
  return end === -1 ? data.byteLength : end;
}
export function findUTF18CodePointEnd(buf: Uint8Array, offset: number, end = buf.byteLength): number {
  while (offset < end) {
    const code = buf[offset];
    const size = code < 0x80 ? 1 : code < 0xe0 ? 2 : code < 0xf0 ? 3 : code < 0xf8 ? 4 : code < 0xfc ? 5 : 6;
    if (offset + size > end) break;
    offset += size;
  }
  return offset;
}
