// 平台无关的 KV 存储接口

export interface Storage {
  // 本地持久化存储可以为单个 JAR key 回填映射；远端 KV 只读聚合后的 durable 索引，
  // 避免把每个 JAR 请求放大成远程写并清空配置响应缓存。
  readonly localWriteBackfill?: boolean;
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  // 绕过“值未变化则跳过写”的优化，仅用于必须确保状态切换落盘的键。
  putForced?(key: string, value: string): Promise<void>;
  getDiagnostics?(): Record<string, unknown> | Promise<Record<string, unknown>>;
}
