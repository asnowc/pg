# 编解码器

复制默认映射后再扩展，避免影响其他 SQL 生成器。

## 参数编码

`JsDataEncoder` 用于固定字节长度的值；`JsDataEncoderFactory` 可按参数值计算长度并分段写入。编码器要提供 PostgreSQL 类型 OID、文本表示，以及实际二进制写入逻辑。写入后应推进 `writer.writeOffset`。完成前声明的字节数必须与实际写入相符。

映射可按 JavaScript 类型名、对象构造函数或 `setJsDataTypeFlag()` 指定的标记查找。映射条目也可以是根据具体值选择编码器的函数。

## 结果解码

结果列以 PostgreSQL 类型 OID 查找解码器。简单查询使用文本解码，扩展查询使用二进制解码。读取二进制时检查可读字节数并推进 `reader.readableStart`；字节暂时不足时返回 `undefined`。为需要跨多次读取保存状态的解码器注册工厂，以隔离每列的状态。

下面复制默认映射，并让 `int4` 结果返回字符串：

```ts
import { PgOid, type PgColumnDataDecoder } from "@asla/pg";
import { createSqlBuilder, JS_DATA_ENCODER_V1, PG_DATA_DECODER_V1 } from "@asla/pg/sql";

const int4AsText: PgColumnDataDecoder<string> = {
  decodeText: (value) => value,
  decodeBinary(reader) {
    if (reader.readableLength < 4) return undefined;
    const value = reader.view.getInt32(reader.readableStart);
    reader.readableStart += 4;
    return String(value);
  },
};

const decoders = new Map(PG_DATA_DECODER_V1);
decoders.set(PgOid.INT4, int4AsText);
const sql = createSqlBuilder(JS_DATA_ENCODER_V1, decoders);
```
