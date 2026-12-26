import { PgAuthenticationError } from "@/error.ts";
import type { PgAuthenticationExchangeOptions, PgSaslExchange } from "@/interface/Connection.ts";
import { decodeUTF16String } from "@internal/string.ts";
import { AuthCode } from "../const.ts";
import { encodePasswordMessage } from "../encode.ts";
import { PgProtocolError } from "@internal/error.ts";
import { ReadableBuffer } from "@internal/ReadBuffer.ts";
import { BufferWriterQueue } from "@internal/BufferWriterQueue.ts";

export type AuthenticationData = true | Promise<void>;

export interface AuthParser<T> {
  authCode: string;
  next(reader: ReadableBuffer, code?: number): undefined | T;
}
export function getAuthParser(
  code: number,
  writer: BufferWriterQueue,
  options: PgAuthenticationExchangeOptions,
): AuthParser<AuthenticationData> {
  switch (code) {
    case AuthCode.CLEARTEXT_PWD:
      return new AuthCleartextPasswordParser(writer, options);
    case AuthCode.SASL:
      return new AuthSASLParser(writer, options);
    case AuthCode.MD5_PWD:
      throw createUnsupportedAuthenticationMethod("MD5");
    case AuthCode.GSS:
      throw createUnsupportedAuthenticationMethod("GSSAPI");
    case AuthCode.SSPI:
      throw createUnsupportedAuthenticationMethod("SSPI");
    default:
      throw createUnsupportedAuthenticationMethod("Code(" + code.toString() + ")");
  }
}

class AuthSASLParser implements AuthParser<Promise<void> | true> {
  constructor(
    private writer: BufferWriterQueue,
    private options: PgAuthenticationExchangeOptions,
  ) {}
  authCode = "SASL";
  f1?: {
    mechanisms: string[];
    exchange?: PgSaslExchange;
  };
  next(reader: ReadableBuffer, code?: number): Promise<void> | true | undefined {
    if (!this.f1) {
      this.f1 = this.start(reader);
      return;
    }
    const state = this.f1.exchange;
    switch (code) {
      case AuthCode.SASL_CONTINUE: {
        this.authCode = "SASL_CONTINUE";
        const data = reader.buffer.subarray(reader.readableStart, reader.readableEnd);
        reader.readableStart = reader.readableEnd;
        if (!state)
          throw new PgAuthenticationError("PostgreSQL sent SASLContinue before a SASL exchange was established");
        this.writer.pushWrite(async (writer) => {
          const message = encodePasswordMessage({ data: await state.continue(data) });
          return writer.writeData(message);
        });
        return;
      }
      case AuthCode.SASL_FINAL: {
        const data = reader.buffer.subarray(reader.readableStart, reader.readableEnd);
        reader.readableStart = reader.readableEnd;
        if (!state) throw new PgAuthenticationError("PostgreSQL sent SASLFinal before a SASL exchange was established");
        return state.final?.(data) ?? true;
      }
      default:
        throw new PgAuthenticationError(`Unexpected authentication message during SASL exchange; code: ${code}`);
    }
  }
  start(reader: ReadableBuffer): NonNullable<typeof this.f1> {
    const data = reader.buffer.subarray(reader.readableStart, reader.readableEnd);
    reader.readableStart = reader.readableEnd;
    const mechanisms = decodeSASLMechanisms(data, 0);
    if (!mechanisms) {
      throw new PgProtocolError("Invalid AuthenticationSASL message: missing terminator");
    }

    this.writer.pushWrite(async (writer) => {
      const options = this.options;
      const password = typeof options.password === "function" ? await options.password() : options.password;
      const createExchange = options.createSaslExchange ?? createScramExchange;
      const exchange = await createExchange({ mechanisms, user: options.user, password });
      const data = await exchange.initialResponse();
      this.f1!.exchange = exchange;
      const message = encodePasswordMessage({ mechanism: exchange.mechanism, data });
      return writer.writeData(message);
    });
    return { mechanisms };
  }
}
class AuthCleartextPasswordParser implements AuthParser<true> {
  constructor(
    private writer: BufferWriterQueue,
    private options: PgAuthenticationExchangeOptions,
  ) {}
  authCode = "CLEAR_TEXT";
  next(reader: ReadableBuffer): true | undefined {
    this.writer.pushWrite(async (writer) => {
      let password = this.options.password;
      if (typeof password === "function") password = await password();
      if (password === undefined) {
        throw new PgAuthenticationError("PostgreSQL requested a password, but none was provided");
      }
      const message = encodePasswordMessage({ password });
      return writer.writeData(message);
    });
    return true;
  }
}

function createUnsupportedAuthenticationMethod(method: string) {
  throw new Error(`Unsupported PostgreSQL authentication method: ${method}`);
}
function decodeSASLMechanisms(body: Uint8Array, offset: number): string[] | undefined {
  const mechanisms: string[] = [];
  while (offset < body.byteLength) {
    const end = body.indexOf(0, offset);
    if (end === offset) return mechanisms;
    if (end === -1)
      throw new PgAuthenticationError("Invalid AuthenticationSASL message: mechanism name is not NUL-terminated");
    const mechanism = decodeUTF16String(body.subarray(offset, end));
    offset = end + 1;
    mechanisms.push(mechanism);
  }
  return undefined;
}

async function createScramExchange(context: {
  mechanisms: readonly string[];
  user: string;
  password?: string;
}): Promise<PgSaslExchange> {
  const { mechanisms, user, password } = context;
  if (!mechanisms.includes("SCRAM-SHA-256")) {
    throw new PgAuthenticationError(
      "PostgreSQL did not offer SCRAM-SHA-256; configure a supported server mechanism or provide createSaslExchange",
    );
  }
  if (password === undefined) {
    throw new PgAuthenticationError("PostgreSQL requested SCRAM-SHA-256 but no password was provided", {
      mechanism: "SCRAM-SHA-256",
    });
  }
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const nonceBytes = crypto.getRandomValues(new Uint8Array(18));
  const nonce = nonceBytes.toBase64();
  const escapedUser = user.replaceAll("=", "=3D").replaceAll(",", "=2C");
  const clientFirstBare = `n=${escapedUser},r=${nonce}`;
  let serverSignature: string | undefined;
  return {
    mechanism: "SCRAM-SHA-256",
    initialResponse: () => encoder.encode(`n,,${clientFirstBare}`),
    async continue(challenge) {
      const serverFirst = decoder.decode(challenge);
      const attributes = Object.fromEntries(serverFirst.split(",").map((item) => [item[0], item.slice(2)]));
      if (!attributes.r?.startsWith(nonce) || !attributes.s || !attributes.i) {
        throw new PgAuthenticationError("Invalid SCRAM server-first message", { mechanism: "SCRAM-SHA-256" });
      }
      const iterations = Number(attributes.i);
      if (!Number.isSafeInteger(iterations) || iterations <= 0) {
        throw new PgAuthenticationError("Invalid SCRAM iteration count", { mechanism: "SCRAM-SHA-256" });
      }
      const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
      const saltedPassword = new Uint8Array(
        await crypto.subtle.deriveBits(
          {
            name: "PBKDF2",
            hash: "SHA-256",
            salt: Uint8Array.fromBase64(attributes.s),
            iterations,
          },
          key,
          256,
        ),
      );
      const clientKey = await hmac(saltedPassword, encoder.encode("Client Key"));
      const storedKey = new Uint8Array(await crypto.subtle.digest("SHA-256", clientKey));
      const clientFinalWithoutProof = `c=biws,r=${attributes.r}`;
      const authMessage = encoder.encode(`${clientFirstBare},${serverFirst},${clientFinalWithoutProof}`);
      const clientSignature = await hmac(storedKey, authMessage);
      const proof = clientKey.map((value, index) => value ^ clientSignature[index]);
      const serverKey = await hmac(saltedPassword, encoder.encode("Server Key"));
      serverSignature = (await hmac(serverKey, authMessage)).toBase64();
      return encoder.encode(`${clientFinalWithoutProof},p=${proof.toBase64()}`);
    },
    final(data) {
      const finalMessage = decoder.decode(data);
      if (finalMessage.startsWith("e=")) {
        throw new PgAuthenticationError(
          `PostgreSQL reported a SCRAM authentication failure: ${finalMessage.slice(2)}`,
          { mechanism: "SCRAM-SHA-256" },
        );
      }
      if (!serverSignature || finalMessage !== `v=${serverSignature}`) {
        throw new PgAuthenticationError("SCRAM server signature verification failed", { mechanism: "SCRAM-SHA-256" });
      }
    },
  };
}

async function hmac(
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
}
