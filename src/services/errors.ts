/**
 * 统一错误类型：所有非 2xx 响应、超时、断网、取消都归一为这里定义的错误类，
 * 上层（页面、表单、全局提示、TanStack Query）只需识别这四类。
 */
export type FieldErrors = Record<string, string>;

export interface ApiErrorInit {
  status: number;
  code: string;
  message: string;
  detail?: unknown;
  requestId: string;
  url?: string;
  fieldErrors?: FieldErrors | null;
}

/** 后端错误体 {code, message, detail} 归一后的错误对象。 */
export class ApiError extends Error {
  readonly name = "ApiError";
  readonly status: number;
  readonly code: string;
  readonly detail: unknown;
  readonly requestId: string;
  readonly url: string | undefined;
  /** 422 等校验错误归一出的字段错误映射；非表单错误为 null。 */
  readonly fieldErrors: FieldErrors | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.detail = init.detail;
    this.requestId = init.requestId;
    this.url = init.url;
    this.fieldErrors =
      init.fieldErrors ?? (init.status === 422 ? toFieldErrors(init.detail) : null);
  }

  get isClientError(): boolean {
    return this.status >= 400 && this.status < 500;
  }

  get isServerError(): boolean {
    return this.status >= 500;
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      status: this.status,
      code: this.code,
      message: this.message,
      detail: this.detail,
      requestId: this.requestId,
      fieldErrors: this.fieldErrors,
    };
  }
}

export interface TimeoutErrorInit {
  timeoutMs: number;
  requestId: string;
  url?: string;
}

/** 超时错误：由 15 秒 AbortController 定时器触发，与调用方主动取消区分开。 */
export class TimeoutError extends Error {
  readonly name = "TimeoutError";
  readonly code = "REQUEST_TIMEOUT";
  readonly timeoutMs: number;
  readonly requestId: string;
  readonly url: string | undefined;

  constructor(init: TimeoutErrorInit) {
    super(`请求超时（超过 ${init.timeoutMs} 毫秒）`);
    this.timeoutMs = init.timeoutMs;
    this.requestId = init.requestId;
    this.url = init.url;
  }
}

export type CancelReason = "navigation" | "caller";

/** 请求被取消：路由切换（cancelOnNavigate）或调用方 signal。 */
export class RequestCancelledError extends Error {
  readonly name = "RequestCancelledError";
  readonly code = "REQUEST_CANCELLED";
  readonly reason: CancelReason;
  readonly url: string | undefined;

  constructor(reason: CancelReason, url?: string) {
    super(reason === "navigation" ? "路由已切换，请求被取消" : "请求已被调用方取消");
    this.reason = reason;
    this.url = url;
  }
}

export interface NetworkErrorInit {
  requestId: string;
  url?: string;
  message?: string;
  cause?: unknown;
}

/** 网络层错误（DNS、断网、连接被拒等），可被 GET 自动重试。 */
export class NetworkError extends Error {
  readonly name = "NetworkError";
  readonly code = "NETWORK_ERROR";
  readonly requestId: string;
  readonly url: string | undefined;

  constructor(init: NetworkErrorInit) {
    super(init.message ?? "网络连接失败，请检查网络后重试", init.cause !== undefined ? { cause: init.cause } : undefined);
    this.requestId = init.requestId;
    this.url = init.url;
  }
}

const LOCATION_PREFIXES = new Set(["body", "query", "path", "header", "params", "data"]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fieldNameFromLocation(location: unknown): string {
  if (!Array.isArray(location)) return "";
  const parts: string[] = [];
  for (const part of location) {
    if (typeof part !== "string" || !part) continue;
    if (parts.length === 0 && LOCATION_PREFIXES.has(part)) continue;
    parts.push(part);
  }
  return parts.join(".");
}

function messageFromItem(item: unknown): string {
  if (typeof item === "string") return item.trim();
  if (Array.isArray(item)) return item.length > 0 ? messageFromItem(item[0]) : "";
  if (!isRecord(item)) return "";
  const candidates = [item.msg, item.message, item.error, item.detail];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return "";
}

/**
 * 把后端 422 的 detail 转成 {字段名: 提示}：
 * - FastAPI 风格数组：[{loc: ["body","email"], msg: "..."}]，loc 去掉 body/query 等前缀后以点连接；
 * - 简约风格对象：{email: "..."} 或 {email: ["..."]} 或 {email: {message: "..."}}。
 * 无法识别时返回 null，避免把一段自由文本硬塞进表单字段。
 */
export function toFieldErrors(detail: unknown): FieldErrors | null {
  if (detail === null || detail === undefined || typeof detail === "string") return null;
  const result: FieldErrors = {};
  if (Array.isArray(detail)) {
    for (const item of detail) {
      if (!isRecord(item)) continue;
      const field = fieldNameFromLocation(item.loc) || (typeof item.field === "string" ? item.field : "");
      const message = messageFromItem(item);
      if (field && message) result[field] = message;
    }
  } else if (isRecord(detail)) {
    for (const [field, value] of Object.entries(detail)) {
      const message = messageFromItem(value);
      if (field && message) result[field] = message;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

export function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400: return "请求参数有误";
    case 401: return "登录状态已失效，请重新登录";
    case 403: return "无权限";
    case 404: return "请求的资源不存在";
    case 409: return "数据冲突，请刷新后重试";
    case 422: return "提交内容有误，请检查表单";
    case 429: return "请求过于频繁，请稍后再试";
    default:
      return status >= 500 ? "服务暂时不可用，请稍后重试" : `请求失败（HTTP ${status}）`;
  }
}

/** 把后端错误体（或非 JSON 响应）归一为 ApiError，requestId 用于对账与「复制请求 ID」。 */
export function apiErrorFromBody(
  status: number,
  body: unknown,
  requestId: string,
  url?: string,
): ApiError {
  const record = isRecord(body) ? body : {};
  const nested = isRecord(record.error) ? record.error : {};
  const rawCode = record.code ?? nested.code;
  const rawMessage = record.message ?? nested.message;
  const code = typeof rawCode === "string" && rawCode.trim() ? rawCode.trim() : `HTTP_${status}`;
  const message = typeof rawMessage === "string" && rawMessage.trim() ? rawMessage.trim() : defaultMessageForStatus(status);
  const detail = record.detail !== undefined ? record.detail : nested.detail;
  return new ApiError({ status, code, message, detail, requestId, url });
}
