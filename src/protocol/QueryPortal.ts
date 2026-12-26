import type { SqlStatement } from "@/interface/Query.ts";
import { BufferEncoder, Uint8ArrayEncoder, UTF16BufferEncoder } from "./encoder/common.ts";
import { calcCStringByteLength } from "@internal/string.ts";
import { NullByteError } from "@internal/error.ts";
import { PreparedStatement } from "@/class/PreparedStatement.ts";
import type { QueryableStatement } from "@/class/Queryable.ts";
import { QueryPortalOptions, QueryPortal } from "./portal/QueryPortal.ts";
import { ReceiverType } from "./portal/QueryTask.ts";

export * from "./portal/QueryPortal.ts";
export * from "./portal/QueryTask.ts";

export class StatementPortal<T = unknown> extends QueryPortal<T> {
  constructor(statement: SqlStatement | QueryableStatement, options: QueryPortalOptions = {}) {
    let preparedStatement: PreparedStatement;
    if (typeof statement === "string" || statement instanceof Uint8Array) {
      preparedStatement = new PreparedStatement(statement);
    } else if (isQueryableStatement(statement)) {
      preparedStatement = statement.preparedStatement;
      options = { ...options, decoder: statement.getDecoder };
    } else {
      preparedStatement = statement;
    }
    super(ReceiverType.ExtendedQuery, options);
    this.statement = preparedStatement;
  }
  readonly statement: PreparedStatement;
}

export class MultipleStatementPortal extends QueryPortal {
  constructor(
    readonly statements: string | Uint8Array,
    options: QueryPortalOptions = {},
  ) {
    super(ReceiverType.SimpleQuery, options);
    if (typeof statements === "string") {
      this.encoder = new UTF16BufferEncoder(statements);
      this.statementsLength = calcCStringByteLength(statements);
    } else if (statements instanceof Uint8Array) {
      if (statements.includes(0)) throw new NullByteError("simple query SQL");
      this.statementsLength = statements.byteLength;
      this.encoder = new Uint8ArrayEncoder(statements);
    } else {
      throw new Error("Simple query SQL must be a string or a UTF-8 Uint8Array");
    }
  }
  readonly statementsLength: number;
  readonly encoder: BufferEncoder;
}

export function isQueryableStatement(item: object): item is QueryableStatement {
  return (
    ("preparedStatement" satisfies keyof QueryableStatement) in item &&
    item.preparedStatement instanceof PreparedStatement &&
    ("getDecoder" satisfies keyof QueryableStatement) in item &&
    (typeof item.getDecoder === "function" || item.getDecoder instanceof Map)
  );
}
