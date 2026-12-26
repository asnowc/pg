import { BackendMessageCode, NOTICE_STANDARD_FIELD_MAP, PgFormat, PgTransactionStatus } from "./const.ts";
import type { PgErrorFields, PgNoticeFields } from "@/interface/protocol.ts";
import { decodeUTF16String, findCStringTerminator } from "@internal/string.ts";
import { PgProtocolError } from "@internal/error.ts";
import { getFormat } from "./decoder/common.ts";
export * from "./decoder/CStringDecoder.ts";
export * from "./decoder/common.ts";

// 启动消息

export function decodeNegotiateProtocolVersion(data: Uint8Array, view: DataView) {
  let offset = 0;
  const newestMinorVersion = view.getInt32(offset);
  offset += 4;
  const count = view.getUint32(offset);
  offset += 4;

  const unsupportedOptions: string[] = new Array(count);
  for (let index = 0; index < count; index++) {
    const end = data.indexOf(0, offset);
    if (end === -1) break;
    unsupportedOptions[index] = decodeUTF16String(data.subarray(offset, end));
    offset = end + 1;
  }
  return { newestMinorVersion, unsupportedOptions };
}
export interface PgBackendKeyData {
  processId: number;
  /** 协议 3.0 使用的 32 位取消请求密钥。 */
  secretKey: number;
}
export function decodeBackendKeyData(body: Uint8Array, view: DataView): PgBackendKeyData {
  const byteLength = body.byteLength;
  if (byteLength !== 8) {
    throw new Error("Unsupported BackendKeyData message length; expected the PostgreSQL protocol 3.0 format");
  }
  const processId = view.getInt32(0);
  const secretKey = view.getUint32(4);
  return {
    /** 后端进程 ID，用于构造 CancelRequest。 */
    processId,
    /** 后端取消请求密钥，不是用户认证凭据。 */
    secretKey,
  };
}
/*
application_name    scram_iterations
client_encoding     search_path
DateStyle           server_encoding
default_transaction_read_only	server_version
in_hot_standby      session_authorization
integer_datetimes   standard_conforming_strings
IntervalStyle       TimeZone
is_superuser

*/
export function decodeParameterStatus(body: Uint8Array) {
  let next = findCStringTerminator(body, 0);
  const name = decodeUTF16String(body.subarray(0, next));
  const offset = next + 1;
  next = findCStringTerminator(body, offset);
  const value = decodeUTF16String(body.subarray(offset, next));
  return { name, value };
}

export function decodeParameterDescription(data: Uint8Array, view: DataView) {
  const count = view.getUint16(0);
  let offset = 2;
  const dataTypeOids: number[] = new Array(count);
  for (let index = 0; index < count; index++) {
    dataTypeOids[index] = view.getUint32(offset);
    offset += 4;
  }
  return dataTypeOids;
}

export function decodeReadyForQuery(body: Uint8Array): PgTransactionStatus {
  const statusCode = body[0];
  if (
    statusCode !== PgTransactionStatus.Idle &&
    statusCode !== PgTransactionStatus.Transaction &&
    statusCode !== PgTransactionStatus.Failed
  ) {
    throw new PgProtocolError(`Invalid ReadyForQuery transaction status: ${statusCode}`);
  }
  return statusCode;
}

export function decodeCopyResponse(
  data: Uint8Array,
  view: DataView,
  code: BackendMessageCode.CopyInResponse | BackendMessageCode.CopyOutResponse | BackendMessageCode.CopyBothResponse,
) {
  const overallFormat = data[0];
  if (overallFormat !== PgFormat.text && overallFormat !== PgFormat.binary) {
    throw new PgProtocolError(`Invalid PostgreSQL COPY format code: ${overallFormat}`);
  }
  let offset = 1;
  const count = view.getUint16(offset);
  offset += 2;
  const columnFormats: PgFormat[] = new Array(count);
  for (let index = 0; index < count; index++) {
    columnFormats[index] = getFormat(view.getInt16(offset));
    offset += 2;
  }
  return { overallFormat, columnFormats };
}

// 通知

export function decodeNotification(body: Uint8Array, view: DataView) {
  let offset = 0;
  const processId = view.getInt32(0);
  offset += 4;
  let next = findCStringTerminator(body, offset);
  const channel = decodeUTF16String(body.subarray(offset, next));
  offset = next + 1;
  next = findCStringTerminator(body, offset);
  const payload = decodeUTF16String(body.subarray(offset, next));
  offset = next + 1;
  return { processId, channel, payload };
}

export function decodeError(body: Uint8Array): PgErrorFields {
  return decodeErrorOrNoticeResponse<PgErrorFields>(body);
}
export function decodeNotice(body: Uint8Array): PgNoticeFields {
  return decodeErrorOrNoticeResponse<PgNoticeFields>(body);
}
function decodeErrorOrNoticeResponse<T extends PgErrorFields | PgNoticeFields>(body: Uint8Array) {
  const fields: { [key in keyof T]?: any } = {};
  const unknown: Record<string, string> = {};
  const total = body.byteLength;
  let offset: number = 0;
  let fieldCode: number;
  while (offset < total) {
    fieldCode = body[offset++];
    if (fieldCode === 0) break;
    const next = findCStringTerminator(body, offset);
    const value = decodeUTF16String(body.subarray(offset, next));
    offset = next + 1;

    const key = String.fromCharCode(fieldCode);
    const name = NOTICE_STANDARD_FIELD_MAP[key];
    if (name) fields[name] = value;
    else unknown[key] = value;
  }
  if (fields.position) fields.position = Number(fields.position);
  if (fields.line) fields.line = Number(fields.line);
  if (unknown["p"] && unknown["q"]) {
    fields.internal = { position: Number(unknown["p"]), query: unknown["q"] };
  }
  if (typeof fields.severityText !== "string") fields.severityText = "";
  if (typeof fields.severityCode !== "string") fields.severityCode = "";
  if (typeof fields.code !== "string") fields.code = "";
  if (typeof fields.message !== "string") fields.message = "";

  return fields as T;
}
