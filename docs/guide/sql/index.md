# SQL 生成器与编解码

`createSqlBuilder(encoderMap, decoderMap)` 创建 SQL 模板标签。编码器把 JavaScript 参数写给 PostgreSQL，解码器按结果列类型把数据转回 JavaScript。

| 用法                 | 行为                                                  |
| -------------------- | ----------------------------------------------------- |
| `sql` 模板标签       | 绑定普通插值，生成可读取结果行的单条语句              |
| `sql.create(text)`   | 把完整的单条 SQL 文本包装为可解码语句，不绑定参数     |
| `sql.multiple(text)` | 为简单查询批次添加列解码器，不绑定参数                |
| `sql.raw(fragment)`  | 将可信 SQL 片段直接插入模板，不转义；不要传入外部输入 |

从[默认编解码器](./default-codecs.md)开始。要改写某个类型，见[编解码器](./codecs.md)；要直接构造语句并按列选择解码器，见[自定义 Queryable 语句](./queryable.md)。
