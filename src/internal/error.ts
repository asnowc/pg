/**
 * 报文格式、长度或状态违反 PostgreSQL 协议。
 */
export class PgProtocolError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
  }
}
export class UnexpectedEOFError extends Error {
  constructor(message = "PostgreSQL closed the transport before the expected response arrived") {
    super(message);
  }
}
export class InternalError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`@asla/pg internal error: ${message}`, options);
  }
}

export class SessionDestroyedError extends Error {
  constructor(cause?: unknown) {
    super("The PostgreSQL session has been destroyed", { cause });
  }
}

export class NoDecoderError extends Error {
  constructor(OID: number, columnName: string, index: number) {
    super(
      `No PostgreSQL decoder registered for column ${JSON.stringify(columnName)} (index ${index}, type OID ${OID})`,
    );
  }
}
export class NoEncoderError extends Error {
  constructor(dataType: string) {
    super(`No PostgreSQL parameter encoder registered for JavaScript type ${dataType}`);
  }
}

export class HandleUnavailableError extends Error {
  constructor(message = "The handle is unavailable") {
    super(message);
  }
}

export class NullByteError extends Error {
  constructor(field = "PostgreSQL C string") {
    super(`${field} cannot contain a NUL byte`);
  }
}
export class PgSessionRecoverableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PgSessionRecoverableError";
  }
}

export function isRecoverableError(error: unknown): error is PgSessionRecoverableError {
  return error instanceof PgSessionRecoverableError;
}
