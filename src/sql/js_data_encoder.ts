import type { JsDataEncodeDefined, JSDataEncoderMap } from "@asla/pg";
import {
  booleanEncoder,
  bytesEncoder,
  f64Encoder,
  int32Encoder,
  int64Encoder,
  stringEncoder,
} from "./_encoder/base.ts";
import { jsonbEncoder } from "./_encoder/json.ts";
import {
  dateEncoder,
  instantEncoder,
  plainDateEncoder,
  plainDateTimeEncoder,
  plainTimeEncoder,
} from "./_encoder/date_time.ts";

/**
 * 内置 V1 参数编码映射，覆盖常用 JavaScript、字节数组及 Temporal 类型。
 * @public
 * @since 0.3.0
 */
export const JS_DATA_ENCODER_V1: JSDataEncoderMap = createJsDataEncoderV1();

/** @__NO_SIDE_EFFECTS__ */
function createJsDataEncoderV1(): JSDataEncoderMap {
  const map = new Map<
    Function | string | number,
    JsDataEncodeDefined | ((value: unknown) => JsDataEncodeDefined | undefined)
  >();
  map.set("string", stringEncoder);
  map.set("number", (value) => (Number.isInteger(value) ? int32Encoder : f64Encoder));
  map.set("bigint", int64Encoder);
  map.set("boolean", booleanEncoder);
  map.set(Object, (value) => {
    if (Object.getPrototypeOf(value) === Object.prototype) return jsonbEncoder;
    return undefined;
  });
  map.set(Uint8Array, bytesEncoder);
  map.set(Temporal.PlainDate, plainDateEncoder);
  map.set(Temporal.PlainTime, plainTimeEncoder);
  map.set(Temporal.PlainDateTime, plainDateTimeEncoder);
  map.set(Temporal.Instant, instantEncoder);
  map.set(Date, dateEncoder);
  return map;
}
