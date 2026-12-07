import type { JsDataEncodeDefined, WritableBuffer } from "@/interface/js_data_encoder.ts";
import { PgOid } from "@/util/pg_oid.ts";

const POSTGRES_EPOCH_DATE = Temporal.PlainDate.from("2000-01-01");
const POSTGRES_EPOCH_INSTANT = Temporal.Instant.from("2000-01-01T00:00:00Z");

export const plainDateEncoder: JsDataEncodeDefined<Temporal.PlainDate> = {
  oid: PgOid.DATE,
  encodeToText: (value) => value.toString(),
  byteLength: 4,
  encodeInto: (writer, value) => {
    writer.view.setInt32(writer.writeOffset, POSTGRES_EPOCH_DATE.until(value, { largestUnit: "day" }).days);
    writer.writeOffset += 4;
  },
};
export const plainTimeEncoder: JsDataEncodeDefined<Temporal.PlainTime> = {
  oid: PgOid.TIME,
  encodeToText: (value) => value.toString(),
  byteLength: 8,
  encodeInto: (writer, value) => {
    (writer.view.setBigInt64(writer.writeOffset, plainTimeToMicroseconds(value)), (writer.writeOffset += 8));
  },
};
export const plainDateTimeEncoder: JsDataEncodeDefined<Temporal.PlainDateTime> = {
  oid: PgOid.TIMESTAMP,
  encodeToText: (value) => value.toString(),
  byteLength: 8,
  encodeInto: (writer, value) => encodeTimestampInto(writer, value.toZonedDateTime("UTC").toInstant()),
};
export const instantEncoder: JsDataEncodeDefined<Temporal.Instant> = {
  oid: PgOid.TIMESTAMPTZ,
  encodeToText: (value) => value.toString(),
  byteLength: 8,
  encodeInto: encodeTimestampInto,
};
export const dateEncoder: JsDataEncodeDefined<Date> = {
  oid: PgOid.TIMESTAMPTZ,
  encodeToText: (value) => value.toISOString(),
  byteLength: 8,
  encodeInto: (writer, value) => encodeTimestampInto(writer, Temporal.Instant.fromEpochMilliseconds(value.getTime())),
};

function plainTimeToMicroseconds(value: Temporal.PlainTime): bigint {
  return (
    BigInt(value.hour) * 3_600_000_000n +
    BigInt(value.minute) * 60_000_000n +
    BigInt(value.second) * 1_000_000n +
    BigInt(value.millisecond) * 1000n +
    BigInt(value.microsecond) +
    BigInt(value.nanosecond) / 1000n
  );
}

function encodeTimestampInto(writer: WritableBuffer, value: Temporal.Instant): true {
  const microseconds = (value.epochNanoseconds - POSTGRES_EPOCH_INSTANT.epochNanoseconds) / 1000n;
  writer.view.setBigInt64(writer.writeOffset, microseconds);
  writer.writeOffset += 8;
  return true;
}
