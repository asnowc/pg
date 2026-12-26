import type { PgConnectOptions, TLSEncryptionOptions } from "@/interface/Connection.ts";
import { PROTOCOL_VERSION, TLSResponseCode } from "./const.ts";
import { PgAuthenticationError } from "@/error.ts";
import { encodeNegotiateTlsMessage, encodeStartupMessage } from "./encode.ts";
import { AuthenticationResult, startAuthentication } from "./auth.ts";
import { UnexpectedEOFError } from "@internal/error.ts";
import { PgSession } from "@/protocol.ts";
import type { DataStream } from "@internal/DataStream.ts";
import { ConnectionSource } from "@/interface/Connection.ts";
import { DuplexBufferStream, isNodeDuplex } from "@/internal/DuplexBufferStream.ts";
import { NetConnBufferStream, isNetConn } from "@/internal/NetConnBufferStream.ts";

function createDataStream<T extends ConnectionSource>(source: T): DataStream {
  if (isNodeDuplex(source)) {
    return new DuplexBufferStream(source);
  } else if (isNetConn(source)) {
    return new NetConnBufferStream(source);
  } else {
    throw new PgAuthenticationError("Unsupported connection source type");
  }
}

async function startAuth<T extends ConnectionSource>(
  source: T,
  options: PgConnectOptions<T>,
): Promise<{ source: ConnectionSource; stream: DataStream; authResult: AuthenticationResult }> {
  const { encryption, user, database } = options;
  let stream = createDataStream(source);
  let finaleSource: ConnectionSource | null = null;
  if (encryption?.length) {
    for (const option of encryption) {
      if (option.mode === "TLS") {
        finaleSource = await negotiateTls(stream, source, option);
        if (finaleSource) {
          stream = createDataStream(finaleSource);
          break;
        }
      } else {
        throw new PgAuthenticationError(`Unsupported encryption mode: ${option.mode}`);
      }
    }
    if (!finaleSource) {
      throw new PgAuthenticationError(
        "PostgreSQL did not accept any configured encryption mode; the client will not fall back to plaintext",
      );
    }
  } else {
    finaleSource = source;
  }
  try {
    const startupMessage = encodeStartupMessage(PROTOCOL_VERSION, getStartupParameters({ user, database }));
    await stream.writeData(startupMessage);
    await stream.flush();
    const info = await startAuthentication(stream, options);
    return { source: finaleSource, stream, authResult: info };
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

export async function connectPgSession<T extends ConnectionSource>(
  source: T,
  options: PgConnectOptions<T>,
): Promise<PgSession> {
  const { maxMessageSize } = options;
  const { stream, authResult } = await startAuth(source, options);
  return new PgSession({ stream, maxMessageSize, authResult });
}

/**
 * 发送 SSLRequest，并在服务端接受时调用注入的 TLS 升级函数。
 */
async function negotiateTls<T>(
  stream: DataStream,
  source: T,
  encryptionOptions: TLSEncryptionOptions<T>,
): Promise<ConnectionSource | null> {
  await stream.writeData(encodeNegotiateTlsMessage());
  await stream.flush();
  return new Promise((resolve, reject) => {
    stream.startReadLoop(
      (buffer) => {
        const responseCode = buffer.view.getUint8(buffer.readableStart);
        buffer.readableStart++;
        if (responseCode === TLSResponseCode.Accepted) resolve(encryptionOptions.upgradeTLS(source));
        else if (responseCode === TLSResponseCode.Rejected) {
          resolve(null);
        } else {
          reject(
            new PgAuthenticationError(`Unexpected PostgreSQL SSLRequest response byte: 0x${responseCode.toString(16)}`),
          );
        }
        return true;
      },
      () => {
        reject(new UnexpectedEOFError());
      },
      reject,
    );
  });
}
/**
 * StartupMessage 的参数。user 是协议要求的唯一必填参数。
 */
interface PgStartupOptions {
  user: string;
  database?: string;
  applicationName?: string;
  options?: string;
  replication?: false | true | "database";
}
function getStartupParameters(options: PgStartupOptions): Map<string, string> {
  const parameters = new Map<string, string>();
  parameters.set("user", options.user);
  parameters.set("client_encoding", "UTF8");
  if (options.database) parameters.set("database", options.database);
  if (options.applicationName) parameters.set("application_name", options.applicationName);
  if (options.options) parameters.set("options", options.options);
  if (options.replication) parameters.set("replication", options.replication === true ? "true" : options.replication);
  return parameters;
}
