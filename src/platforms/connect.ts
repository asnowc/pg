import type { PgNetConnectOptions } from "@/interface/Connection.ts";
import { PgConnection } from "@/class.ts";
import { connectFromDenoTCP } from "./deno/tcp_connect.ts";
import { connectFromNodeTCP } from "./node/tcp_connect.ts";

/**
 * 通过 TCP 登录 PostgreSQL，自动选择 Node.js 或 Deno 传输。成功后由调用方关闭连接。
 * @returns 认证完成且服务端就绪时兑现；TCP、TLS、认证或协议失败时拒绝。
 * @public
 * @since 0.3.0
 */
export async function connectFromNet(options: PgNetConnectOptions): Promise<PgConnection> {
  if (typeof globalThis.Deno !== "undefined") {
    return connectFromDenoTCP(options);
  } else {
    return connectFromNodeTCP(options);
  }
}
