# 自定义 Queryable 语句

当 SQL 来自自有查询构造器时，可以直接组装 `QueryableStatement`。它由一条 `PreparedStatement` 和列解码函数组成。列解码函数可以根据列名、索引或 OID 选择解码器；传给扩展查询时请用函数形式。

```ts
import { getJsDataEncoder, getPgDataDecoder, PreparedStatement, type QueryableStatement } from "@asla/pg";
import { JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";

const id = 42;
const encoder = getJsDataEncoder(JS_DATA_ENCODER_V1, id);
if (!encoder) throw new Error("未注册参数编码器");

const statement: QueryableStatement<[["id", number]]> = {
  preparedStatement: new PreparedStatement("SELECT $1::int4 AS id", {
    args: [id],
    argsEncoders: [encoder],
  }),
  getDecoder(field) {
    const decoder = getPgDataDecoder(PG_DATA_DECODER_V1, field.typeOID);
    if (!decoder) throw new Error(`未注册类型 ${field.typeOID} 的解码器`);
    return decoder;
  },
};

const row = await conn.query(statement).row();
```

列定义决定 TypeScript 推导结果，不会验证运行时的列名或类型。构造批次时改用 `QueryableStatements`，提供 `statements` 和 `getDecoder`，再传给 `queryMultiple()`。批次没有独立的绑定参数。
