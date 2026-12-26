import { vi } from "vitest";
import { type CreatePoolOptions, type PgConnection, PgPool } from "@asla/pg";
import { createPgConnection } from "@/class/PgConnection.ts";
import { PgSession } from "@/protocol.ts";
import { MockPgMessageDataStream } from "@test/utils/mock_data_stream.ts";

export function createMockConnection(id: number) {
  const stream = new MockPgMessageDataStream();
  const session = new PgSession({
    stream,
    authResult: {
      backendKey: { processId: id, secretKey: id },
      newestMinorVersion: 0,
      unsupportedOptions: [],
    },
  });
  const conn = createPgConnection(session);

  return { session, stream, conn };
}

export function createHarness(options: Omit<CreatePoolOptions, "create"> & { pauseCreate?: boolean } = {}) {
  const { pauseCreate = false, ...poolOptions } = options;
  const connections: ReturnType<typeof createMockConnection>[] = [];
  const pendingCreates: PromiseWithResolvers<PgConnection>[] = [];

  function takePendingCreate() {
    const pending = pendingCreates.shift();
    if (!pending) throw new Error("No pending connection creation");
    return pending;
  }

  function resolveCreate(conn: PgConnection) {
    takePendingCreate().resolve(conn);
  }

  function rejectCreate(error: unknown) {
    takePendingCreate().reject(error);
  }

  const create = vi.fn<CreatePoolOptions["create"]>(async () => {
    if (pauseCreate) {
      const pending = Promise.withResolvers<PgConnection>();
      pendingCreates.push(pending);
      return pending.promise;
    }

    const connection = createMockConnection(connections.length + 1);
    connections.push(connection);
    return connection.conn;
  });
  const pool = new PgPool({ ...poolOptions, create });

  return { pool, connections, create, resolveCreate, rejectCreate };
}
