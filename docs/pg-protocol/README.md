# PostgreSQL 前后端协议文档

本文档面向实现和维护 PostgreSQL 客户端的读者，按协议层次组织，而不是按本库当前支持的功能组织。
默认讨论 Frontend/Backend Protocol **3.0**；涉及其他版本时单独标注。协议能力不等于 `@asla/pg` 已实现的能力。

## 阅读顺序与索引

| 问题                                         | 文档                                                  |
| -------------------------------------------- | ----------------------------------------------------- |
| 消息如何分帧、编码，及官方消息格式入口       | [协议基础与消息](协议基础与消息.md)                   |
| 如何建立连接、协商加密和认证                 | [认证](认证.md)                                       |
| 一条或多条 SQL 如何使用简单查询执行          | [简单查询](简单查询.md)                               |
| 参数、预备语句、Portal、流水线和事务错误恢复 | [扩展查询](扩展查询.md)                               |
| COPY 数据流、流复制及其结束和错误处理        | [COPY 与流复制协议](COPY协议.md)                      |
| 异步消息、取消和连接终止                     | [异步消息与取消](异步与取消.md)                       |
| 旧式函数调用                                 | [协议基础与消息](协议基础与消息.md#旧式-functioncall) |

建议先读协议基础，再按连接建立、查询、特殊模式和连接结束的顺序阅读。各文档侧重常见流程和实现约束；
完整字段、复制子协议及版本相关细节应以对应版本的官方文档为准：

- [PostgreSQL 18 前后端协议](https://www.postgresql.org/docs/18/protocol.html)
- [消息流](https://www.postgresql.org/docs/18/protocol-flow.html)、[消息格式](https://www.postgresql.org/docs/18/protocol-message-formats.html)、
  [错误字段](https://www.postgresql.org/docs/18/protocol-error-fields.html)
- [流复制](https://www.postgresql.org/docs/18/protocol-replication.html)、
  [逻辑复制](https://www.postgresql.org/docs/18/protocol-logical-replication.html)、
  [逻辑复制消息格式](https://www.postgresql.org/docs/18/protocol-logicalrep-message-formats.html)

## 连接状态与同步边界

```text
建立传输连接
  -> 可选加密协商 -> StartupMessage -> 认证和初始化 -> ReadyForQuery
  -> 简单 Query / 扩展 Parse、Bind、Execute / 旧式 FunctionCall
       -> 可进入 COPY 子协议
       -> 查询完成或出错，读取到对应的 ReadyForQuery
  -> 下一个操作，或 Terminate / 连接关闭
```

扩展查询使用 `Sync` 建立同步点；简单查询则以 `Query` 消息为周期。`Flush` 只要求服务端发送缓冲的响应，
不是同步点。`ReadyForQuery` 中的 `I`、`T`、`E` 分别表示空闲、正常事务、失败事务；它表示服务端到达同步边界，
不保证事务提交，也不意味着失败事务已恢复。流水线中可以提前发送操作，客户端必须按请求及同步点顺序关联响应。

`NoticeResponse`、`ParameterStatus` 和 `NotificationResponse` 可能穿插在其他响应中。错误可能使服务端
跳过后续消息；网络中断、协议失步或致命错误可能使连接无法恢复。连接归还连接池前不仅要排空响应，还要确认事务状态
和连接自身可用。

## 版本边界

- Frontend/Backend Protocol 3.0 自 PostgreSQL 7.4 起可用，也是本库使用的协议版本；但本包最低支持 PostgreSQL 9.6，
  因为错误和通知消息的 `V` 字段（非本地化严重级别 `severityNonLocalized`）从 9.6 起提供。
- PostgreSQL 18 引入 3.2；3.1 保留未使用。3.2 的取消密钥变为可变长度，`BackendKeyData` 和
  `CancelRequest` 的格式因此不同。PostgreSQL 18 仍兼容 3.0。
- 请求的次版本不受支持时，服务端可能拒绝连接，也可能通过 `NegotiateProtocolVersion` 协商；不能把服务端版本
  直接等同于当前连接使用的协议版本。
- PostgreSQL 服务器版本、前后端协议版本和逻辑复制插件的协议版本是不同概念。
