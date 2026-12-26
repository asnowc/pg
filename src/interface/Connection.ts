/**
 * 由应用提供的 SASL 认证交换。
 * @public
 * @since 0.3.0
 */
export type PgSaslExchange = {
  /** 服务端公布的机制名称。 */
  readonly mechanism: string;
  /** 生成初始响应；返回 `null` 表示没有初始响应。 */
  initialResponse(): Uint8Array | null | Promise<Uint8Array | null>;
  /** 处理一次服务端挑战；必要时可以调用多次。 */
  continue(challenge: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** 在建立连接之前处理服务端的最终认证消息。 */
  final?(data: Uint8Array): void | Promise<void>;
};
/**
 * PostgreSQL 登录身份和认证回调。
 * @public
 * @since 0.3.0
 */
export type PgAuthenticationExchangeOptions = {
  /** 用于 PostgreSQL 身份验证的用户名。 */
  user: string;
  /** 服务端要求密码时使用；也可按需异步读取。 */
  password?: string | (() => string | Promise<string>);

  /**
   *
   * 覆盖或扩展内置 SCRAM-SHA-256 认证，例如 OAUTHBEARER。
   * @experimental
   */
  createSaslExchange?: (context: CreateSaslExchangeContext) => PgSaslExchange | Promise<PgSaslExchange>;
};

/**
 * 创建自定义 SASL 交换时收到的服务端机制列表、用户和已解析的密码。
 * @public
 * @since 0.3.0
 */
export type CreateSaslExchangeContext = {
  /** 服务端在本次认证中公布的 SASL 机制名称。 */
  mechanisms: readonly string[];
  /** 本次连接使用的 PostgreSQL 用户名。 */
  user: string;
  /** 调用方已解析的密码；未提供时为 undefined。 */
  password?: string;
};

/** @inline */
type PgConnectionBaseOptions = PgAuthenticationExchangeOptions & {
  /** 要连接的 PostgreSQL 数据库名称。 */
  database: string;
  /** 认证后的消息帧长度上限，单位为字节，默认 16 MiB。包含长度字段，不包含类型字节。 */
  maxMessageSize?: number;
};
/**
 * 在应用已打开的传输上建立 PostgreSQL 连接的选项。
 * `database` 指定数据库名。`maxMessageSize` 限制认证后消息帧的字节长度，默认 16 MiB。
 * @public
 * @since 0.3.0
 */
export type PgConnectOptions<T = ConnectionSource> = PgConnectionBaseOptions & {
  /**
   * 按顺序尝试的加密方式，目前仅支持 TLS。省略或传空数组表示不协商；
   * 提供非空数组且协商失败时拒绝连接，不降级到明文。
   */
  encryption?: TLSEncryptionOptions<T>[];
};

/**
 * 建立 TCP 连接并登录 PostgreSQL 的选项。
 * `database` 和 `maxMessageSize` 的含义与 {@link PgConnectOptions} 相同。
 * @public
 * @since 0.3.0
 */
export type PgNetConnectOptions = PgConnectionBaseOptions & {
  /** PostgreSQL TCP 服务端的主机名或 IP 地址。 */
  hostname: string;
  /** PostgreSQL TCP 服务端端口。 */
  port: number;
  /** 采用与 PgConnectOptions.encryption 相同的协商规则，由运行时完成握手。 */
  encryption?: NetTLSEncryptionOptions[];
};
/**
 * TCP 连接的 TLS 配置。
 * @public
 * @since 0.3.0
 */
export type NetTLSEncryptionOptions = {
  mode: "TLS";
  /** 信任的 CA 证书内容（PEM 文本或字节），不是文件路径；省略时使用运行时默认设置。 */
  ca?: Array<string | Uint8Array>;
};

/**
 * 在既有传输上协商 TLS 的配置。
 * @public
 * @since 0.3.0
 */
export type TLSEncryptionOptions<T> = {
  mode: "TLS";
  /** 平台负责 TLS 握手，并返回升级后的同一逻辑连接。 */
  upgradeTLS(connection: T): Promise<ConnectionSource>;
};

/**
 * 可用于 PostgreSQL 连接的异步字节流。
 * @public
 * @since 0.3.0
 */
export type NetConn = {
  /** 立即关闭整个传输。 */
  close: () => void;
  /** 读取到缓冲区并返回实际字节数；读到 EOF 时返回 null。 */
  read: (p: Uint8Array) => Promise<number | null>;
  /** 返回实际写入的字节数，允许部分写入。 */
  write: (p: Uint8Array) => Promise<number>;
  /** 只关闭写端。 */
  closeWrite: () => Promise<void>;
};

/**
 * @public
 * @since 0.3.0
 */
export type NodeDuplex = {
  on: (event: string, listener: (...args: any[]) => void) => void;
  get readable(): boolean;
  get readableEnded(): boolean;
  get errored(): Error | null;
  end: (callback?: (err?: Error) => void) => void;
  destroy: () => void;
  off: (event: string, listener: (...args: any[]) => void) => void;
  write: (chunk: any, callback?: (err?: Error | null) => void) => boolean;
};

/**
 * 已连通、尚未发送 PostgreSQL 启动消息的双工传输。
 * @public
 * @since 0.3.0
 */
export type ConnectionSource = NodeDuplex | NetConn;
