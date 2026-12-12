/**
 * 运行时配置：apiBase 等值在页面加载后由 window.__APP_CONFIG__ 注入（见 public/config.js），
 * 也可由宿主应用调用 configureRuntime() 覆盖；构建期只提供兜底默认值，不把后端地址固化进产物。
 */
export interface RuntimeConfig {
  /** 后端基础地址，例如 /api 或某个反代前缀；不带结尾斜杠。 */
  apiBase: string;
  /** 兜底空间 ID；实际请求优先使用站点模块里的当前空间。 */
  siteId: string;
  /** 默认请求超时（毫秒）。 */
  timeoutMs: number;
}

const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  apiBase: "/api",
  siteId: "default",
  timeoutMs: 15_000,
};

interface InjectedConfig {
  apiBase?: unknown;
  siteId?: unknown;
  timeoutMs?: unknown;
}

type GlobalWithConfig = typeof globalThis & {
  __APP_CONFIG__?: InjectedConfig;
  location?: { origin?: string };
};

let currentConfig: RuntimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
let resolved = false;

function normalizeApiBase(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("运行时配置 apiBase 不能为空");
  const withoutTrailing = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
  return withoutTrailing || "/";
}

function applyPatch(target: RuntimeConfig, patch: Partial<RuntimeConfig>): RuntimeConfig {
  const next: RuntimeConfig = { ...target };
  if (patch.apiBase !== undefined) {
    if (typeof patch.apiBase !== "string") throw new Error("运行时配置 apiBase 必须是字符串");
    next.apiBase = normalizeApiBase(patch.apiBase);
  }
  if (patch.siteId !== undefined) {
    if (typeof patch.siteId !== "string") throw new Error("运行时配置 siteId 必须是字符串");
    next.siteId = patch.siteId.trim() || DEFAULT_RUNTIME_CONFIG.siteId;
  }
  if (patch.timeoutMs !== undefined) {
    const timeout = Number(patch.timeoutMs);
    if (!Number.isFinite(timeout) || timeout <= 0) throw new Error("运行时配置 timeoutMs 必须是正数");
    next.timeoutMs = timeout;
  }
  return next;
}

function readBuildEnv(): Partial<RuntimeConfig> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const patch: Partial<RuntimeConfig> = {};
  if (env["VITE_API_BASE"]) patch.apiBase = env["VITE_API_BASE"];
  if (env["VITE_SITE_ID"]) patch.siteId = env["VITE_SITE_ID"];
  const timeout = env["VITE_REQUEST_TIMEOUT_MS"];
  if (timeout && Number.isFinite(Number(timeout))) patch.timeoutMs = Number(timeout);
  return patch;
}

function readInjectedConfig(): Partial<RuntimeConfig> {
  const injected = (globalThis as GlobalWithConfig).__APP_CONFIG__;
  if (!injected) return {};
  const patch: Partial<RuntimeConfig> = {};
  if (typeof injected.apiBase === "string") patch.apiBase = injected.apiBase;
  if (typeof injected.siteId === "string") patch.siteId = injected.siteId;
  if (injected.timeoutMs !== undefined && Number.isFinite(Number(injected.timeoutMs))) {
    patch.timeoutMs = Number(injected.timeoutMs);
  }
  return patch;
}

/** 首次读取时合并「内置默认值 → 构建期环境变量 → 运行时注入」三层配置。 */
export function resolveRuntimeConfig(): RuntimeConfig {
  if (resolved) return currentConfig;
  currentConfig = applyPatch(applyPatch(DEFAULT_RUNTIME_CONFIG, readBuildEnv()), readInjectedConfig());
  resolved = true;
  return currentConfig;
}

/** 读取当前生效的运行时配置（首次调用时完成解析）。 */
export function getRuntimeConfig(): RuntimeConfig {
  return resolveRuntimeConfig();
}

/** 宿主应用（或测试）覆盖运行时配置，返回合并后的完整配置。 */
export function configureRuntime(patch: Partial<RuntimeConfig>): RuntimeConfig {
  currentConfig = applyPatch(resolveRuntimeConfig(), patch);
  resolved = true;
  return currentConfig;
}

/** 重置为默认值（测试用），可附带覆盖项。 */
export function resetRuntimeConfig(patch: Partial<RuntimeConfig> = {}): RuntimeConfig {
  currentConfig = applyPatch(DEFAULT_RUNTIME_CONFIG, patch);
  resolved = true;
  return currentConfig;
}
