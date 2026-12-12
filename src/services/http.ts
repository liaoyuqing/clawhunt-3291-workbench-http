/**
 * 工作台统一 HTTP 请求层（基于 fetch）。
 *
 * 能力：
 * 1. 基础地址读取运行时配置 apiBase（见 src/config/runtime.ts）；
 * 2. 自动附加 Authorization、每个请求唯一的 X-Request-Id（UUID v4）、当前空间 X-Site-Id；
 * 3. 默认 15 秒超时（AbortController），超时抛 TimeoutError；
 * 4. GET 可标记 cancelOnNavigate，路由切换时自动取消；
 * 5. 仅 GET 的网络错误与 502/503/504 自动重试，最多 2 次，退避 300ms × 2^n；其余方法不自动重试；
 * 6. 非 2xx 统一归一为 ApiError{status, code, message, detail, requestId}；
 * 7. 全局处理事件：401 交给登录态刷新流程，403/422/5xx/断网发布事件由 UI 层呈现。
 */
import { getRuntimeConfig } from "../config/runtime";
import { publishApiEvent } from "./apiEvents";
import { handleUnauthorized, refreshSession, resolveAccessToken } from "./auth";
import { reportNetworkFailure, reportNetworkSuccess } from "./connectivity";
import {
  ApiError,
  NetworkError,
  RequestCancelledError,
  TimeoutError,
  apiErrorFromBody,
  defaultMessageForStatus,
} from "./errors";
import { getNavigationSignal } from "./navigation";
import { createRequestId } from "./requestId";
import { getCurrentSiteId } from "./site";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryScalar = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryScalar | QueryScalar[]>;

export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_GET_RETRIES = 2;
export const RETRY_BASE_DELAY_MS = 300;
/** 非 JSON 响应的错误码：响应体一律按纯文本处理，不做任何解析。 */
export const INVALID_CONTENT_TYPE = "INVALID_CONTENT_TYPE";
/** 非 JSON 响应体在错误 message 中最多保留的字符数。 */
export const ERROR_PREVIEW_LIMIT = 200;

export interface RequestOptions {
  /** 查询串参数；数组会展开为同名多值。 */
  query?: QueryParams;
  /** 请求体：普通对象自动 JSON 序列化，字符串/FormData/URLSearchParams/Blob 原样发送。 */
  body?: unknown;
  headers?: HeadersInit;
  /** 调用方取消信号；被取消时抛 RequestCancelledError。 */
  signal?: AbortSignal;
  /** 单次请求超时毫秒数，默认取运行时配置（15000）。 */
  timeoutMs?: number;
  /** 仅 GET 生效：路由切换时取消该请求。 */
  cancelOnNavigate?: boolean;
  /** 覆盖自动重试次数：GET 默认 2，其余方法默认 0。 */
  retry?: number;
  credentials?: RequestCredentials;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  headers: Headers;
  /** 本次请求（最后一次尝试）的 X-Request-Id。 */
  requestId: string;
}

interface RuntimeLocation {
  location?: { origin?: string };
}

function resolveTimeout(timeoutMs: number | undefined, fallback: number): number {
  const value = timeoutMs ?? fallback;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("请求超时时间必须是正数");
  }
  return value;
}

function appendQuery(url: string, query?: QueryParams): string {
  if (!query) return url;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === undefined || item === null) continue;
        search.append(key, String(item));
      }
      continue;
    }
    search.append(key, String(value));
  }
  const queryString = search.toString();
  if (!queryString) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${queryString}`;
}

/** 拼接完整请求地址：绝对地址原样使用，相对路径拼到 apiBase 之后并按需补 location.origin。 */
export function buildRequestUrl(apiBase: string, path: string, query?: QueryParams): string {
  if (/^https?:\/\//i.test(path)) return appendQuery(path, query);
  const base = apiBase.endsWith("/") && apiBase.length > 1 ? apiBase.slice(0, -1) : apiBase;
  const suffix = path.startsWith("/") ? path : `/${path}`;
  const joined = `${base === "/" ? "" : base}${suffix}`;
  if (/^https?:\/\//i.test(joined)) return appendQuery(joined, query);
  const origin = (globalThis as RuntimeLocation).location?.origin ?? "";
  const withOrigin = origin && joined.startsWith("/") ? `${origin}${joined}` : joined;
  return appendQuery(withOrigin, query);
}

function isRawBody(value: unknown): value is BodyInit {
  if (typeof value === "string") return true;
  if (typeof FormData !== "undefined" && value instanceof FormData) return true;
  if (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) return true;
  if (typeof Blob !== "undefined" && value instanceof Blob) return true;
  if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return true;
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) return true;
  return false;
}

function serializeBody(body: unknown, headers: Headers): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (isRawBody(body)) return body;
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return JSON.stringify(body);
}

async function buildHeaders(input: HeadersInit | undefined, requestId: string): Promise<Headers> {
  const headers = new Headers(input);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  headers.set("X-Request-Id", requestId);
  const siteId = getCurrentSiteId();
  if (siteId) headers.set("X-Site-Id", siteId);
  const token = await resolveAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

interface LinkedSignals {
  signal: AbortSignal;
  dispose: () => void;
}

/** 把调用方 signal、路由切换 signal 与超时 signal 合成为一个 fetch 可用的 signal。 */
function linkSignals(signals: Array<AbortSignal | undefined>): LinkedSignals {
  const controller = new AbortController();
  const cleanups: Array<() => void> = [];
  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      controller.abort();
      break;
    }
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener("abort", onAbort));
  }
  return {
    signal: controller.signal,
    dispose: () => {
      for (const cleanup of cleanups) cleanup();
    },
  };
}

/** 只有 application/json 或 +json 子类型才允许按 JSON 解析。 */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mime = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  return mime === "application/json" || mime.endsWith("+json");
}

/**
 * 非 JSON 响应一律不解析：只截取前 ERROR_PREVIEW_LIMIT 个字符作为纯文本 message，
 * 避免 200 + text/html（例如网关注入页）被当成数据进入业务层。
 */
function invalidContentTypeError(
  response: Response,
  contentType: string,
  text: string,
  requestId: string,
  url: string,
): ApiError {
  const preview = text.slice(0, ERROR_PREVIEW_LIMIT);
  return new ApiError({
    status: response.status,
    code: INVALID_CONTENT_TYPE,
    message: preview,
    detail: { contentType, truncated: text.length > ERROR_PREVIEW_LIMIT },
    requestId,
    url,
  });
}

async function readResponseBody(
  response: Response,
  requestId: string,
  url: string,
): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  // 空响应体不解析，保持与原状态码对应的错误/空数据处理。
  if (!text) return undefined;
  if (!isJsonContentType(contentType)) {
    throw invalidContentTypeError(response, contentType, text, requestId, url);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalidContentTypeError(response, contentType, text, requestId, url);
  }
}
function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

/** 第 n 次重试前的退避间隔：300ms × 2^n（n 从 0 开始）。 */
export function retryDelayMs(attemptIndex: number): number {
  return RETRY_BASE_DELAY_MS * 2 ** attemptIndex;
}

/** 判断错误是否可自动重试：仅 GET 的网络错误与 502/503/504。 */
export function isRetryableError(method: HttpMethod, error: unknown): boolean {
  if (method !== "GET") return false;
  if (error instanceof NetworkError) return true;
  if (error instanceof ApiError) {
    return error.status === 502 || error.status === 503 || error.status === 504;
  }
  return false;
}

async function performRequest<T>(
  method: HttpMethod,
  path: string,
  options: RequestOptions,
): Promise<ApiResponse<T>> {
  const config = getRuntimeConfig();
  const requestId = createRequestId();
  const url = buildRequestUrl(config.apiBase, path, options.query);
  const timeoutMs = resolveTimeout(options.timeoutMs, config.timeoutMs);
  const headers = await buildHeaders(options.headers, requestId);
  const body = method === "GET" ? undefined : serializeBody(options.body, headers);
  const navigationSignal =
    method === "GET" && options.cancelOnNavigate ? getNavigationSignal() : undefined;

  const timeoutController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);
  const linked = linkSignals([timeoutController.signal, options.signal, navigationSignal]);

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body ?? null,
      signal: linked.signal,
      credentials: options.credentials ?? "same-origin",
    });
    if (!response.ok) {
      let errorBody: unknown;
      try {
        errorBody = await readResponseBody(response, requestId, url);
      } catch (error) {
        // 非 JSON 错误页（网关 HTML 等）：保留状态码与 INVALID_CONTENT_TYPE，重试/全局处理照常生效。
        if (error instanceof ApiError) throw error;
        throw new ApiError({
          status: response.status,
          code: `HTTP_${response.status}`,
          message: defaultMessageForStatus(response.status),
          requestId,
          url,
        });
      }
      throw apiErrorFromBody(response.status, errorBody, requestId, url);
    }
    const data = (await readResponseBody(response, requestId, url)) as T;
    reportNetworkSuccess();
    return { data, status: response.status, headers: response.headers, requestId };
  } catch (error) {
    if (error instanceof ApiError || error instanceof TimeoutError || error instanceof RequestCancelledError) {
      throw error;
    }
    if (timedOut) throw new TimeoutError({ timeoutMs, requestId, url });
    if (navigationSignal?.aborted) throw new RequestCancelledError("navigation", url);
    if (options.signal?.aborted) throw new RequestCancelledError("caller", url);
    throw new NetworkError({ requestId, url, cause: error });
  } finally {
    clearTimeout(timer);
    linked.dispose();
  }
}
/** 请求失败后的全局处理（每次逻辑请求只执行一次，重试过程中不重复触发）。 */
async function applyGlobalHandling(error: unknown): Promise<void> {
  if (error instanceof RequestCancelledError) return;
  if (error instanceof TimeoutError) {
    publishApiEvent({
      type: "timeout",
      requestId: error.requestId,
      timeoutMs: error.timeoutMs,
      url: error.url,
    });
    return;
  }
  if (error instanceof NetworkError) {
    reportNetworkFailure();
    publishApiEvent({
      type: "network-error",
      requestId: error.requestId,
      message: error.message,
      url: error.url,
    });
    return;
  }
  if (!(error instanceof ApiError)) return;
  if (error.status === 401) {
    // 401 交给登录态模块：先尝试刷新一次（并发 401 共享同一个刷新 Promise），再通知登录模块。
    await refreshSession();
    handleUnauthorized(error.requestId);
    publishApiEvent({ type: "unauthorized", requestId: error.requestId, url: error.url });
    return;
  }
  if (error.status === 403) {
    publishApiEvent({ type: "forbidden", requestId: error.requestId, url: error.url });
    return;
  }
  if (error.status === 422) {
    publishApiEvent({
      type: "validation",
      requestId: error.requestId,
      fieldErrors: error.fieldErrors ?? {},
      url: error.url,
    });
    return;
  }
  if (error.status >= 500) {
    publishApiEvent({
      type: "server-error",
      status: error.status,
      requestId: error.requestId,
      message: error.message,
      url: error.url,
    });
  }
}

/** 发起请求并返回数据体（最常用）。 */
export async function request<T>(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const response = await requestWithResponse<T>(method, path, options);
  return response.data;
}

/** 发起请求并返回 {data, status, headers, requestId}，需要状态码或响应头时使用。 */
export async function requestWithResponse<T>(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const defaultRetries = method === "GET" ? MAX_GET_RETRIES : 0;
  const retryLimit = Math.max(0, options.retry ?? defaultRetries);
  let attempt = 0;
  for (;;) {
    try {
      return await performRequest<T>(method, path, options);
    } catch (error) {
      if (attempt < retryLimit && isRetryableError(method, error)) {
        await sleep(retryDelayMs(attempt));
        attempt += 1;
        continue;
      }
      await applyGlobalHandling(error);
      throw error;
    }
  }
}

/** 便捷方法集合：http.get / http.post / http.put / http.patch / http.del。 */
export const http = {
  request,
  requestWithResponse,
  get: <T>(path: string, options: RequestOptions = {}) => request<T>("GET", path, options),
  post: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>("POST", path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>("PUT", path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>("PATCH", path, { ...options, body }),
  del: <T>(path: string, options: RequestOptions = {}) => request<T>("DELETE", path, options),
};

export type HttpClient = typeof http;
