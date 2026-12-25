// 平台无关的 KV 存储接口

export interface Storage {
  // 本地持久化存储可以为单个 JAR key 回填映射；远端 KV 只读聚合后的 durable 索引，
  // 避免把每个 JAR 请求放大成远程写并清空配置响应缓存。
  readonly localWriteBackfill?: boolean;
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  // 绕过“值未变化则跳过写”的优化，仅用于必须确保状态切换落盘的键。
  putForced?(key: string, value: string): Promise<void>;
  getDiagnostics?(options?: { includeWriteStats?: boolean }): Record<string, unknown> | Promise<Record<string, unknown>>;
  // 已落盘的当日写入统计（可能落后于当前实例，用于判断配额余量）。
  getStoredWriteStats?(): Promise<Record<string, unknown> | null>;
  // 账号级当日写入用量：先同步落盘计数再叠加本实例增量，跨 isolate 合并。
  getAccountWriteUsage?(): Promise<{
    day: string;
    used: number;
    budget: number;
    hardLimit: number;
    remaining: number;
  } | null>;
}
