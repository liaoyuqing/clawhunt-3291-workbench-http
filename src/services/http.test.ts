// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpResponse, http as mswHttp } from "msw";
import { server } from "../mocks/server";
import { configureRuntime } from "../config/runtime";
import { configureAuth } from "./auth";
import { setCurrentSiteId } from "./site";
import { notifyRouteChange } from "./navigation";
import { subscribeApiEvents, type ApiEvent } from "./apiEvents";
import {
  ApiError,
  NetworkError,
  RequestCancelledError,
  TimeoutError,
  toFieldErrors,
} from "./errors";
import { isUuidV4 } from "./requestId";
import {
  DEFAULT_TIMEOUT_MS,
  ERROR_PREVIEW_LIMIT,
  INVALID_CONTENT_TYPE,
  buildRequestUrl,
  isJsonContentType,
  isRetryableError,
  http,
  retryDelayMs,
} from "./http";

const API_BASE = "http://api.workbench.test/api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** 可被 AbortSignal 中止、且永不自然完成的 fetch 双桩。 */
function abortablePendingFetch() {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const fail = () => reject(new DOMException("The operation was aborted.", "AbortError"));
        if (init?.signal?.aborted) {
          fail();
          return;
        }
        init?.signal?.addEventListener("abort", fail);
      }),
  );
}

function collectEvents(): { events: ApiEvent[]; stop: () => void } {
  const events: ApiEvent[] = [];
  const stop = subscribeApiEvents((event) => events.push(event));
  return { events, stop };
}

beforeEach(() => {
  configureRuntime({ apiBase: API_BASE, siteId: "demo-site", timeoutMs: DEFAULT_TIMEOUT_MS });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("错误归一", () => {
  it("把 FastAPI 风格的 detail 数组解析为字段错误映射", () => {
    const fieldErrors = toFieldErrors([
      { loc: ["body", "email"], msg: "邮箱格式不正确", type: "value_error" },
      { loc: ["body", "profile", "phone"], msg: "手机号不能为空" },
    ]);
    expect(fieldErrors).toEqual({ email: "邮箱格式不正确", "profile.phone": "手机号不能为空" });
  });

  it("兼容对象风格的 detail，并识别不出时返回 null", () => {
    expect(toFieldErrors({ email: "邮箱格式不正确" })).toEqual({ email: "邮箱格式不正确" });
    expect(toFieldErrors({ email: ["邮箱格式不正确"] })).toEqual({ email: "邮箱格式不正确" });
    expect(toFieldErrors({ email: { message: "邮箱格式不正确" } })).toEqual({ email: "邮箱格式不正确" });
    expect(toFieldErrors("参数校验失败")).toBeNull();
    expect(toFieldErrors(null)).toBeNull();
  });

  it("非 JSON 错误页（text/html）不解析，保留状态码并标记 INVALID_CONTENT_TYPE", async () => {
    server.use(
      mswHttp.get("*/api/workbench/tasks", () =>
        new HttpResponse("<html>gateway error</html>", {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      ),
    );
    const error = await http.get("/workbench/tasks").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 500,
      code: INVALID_CONTENT_TYPE,
      message: "<html>gateway error</html>",
    });
    expect(isUuidV4((error as ApiError).requestId)).toBe(true);
  });

  it("200 + text/html 带 <script> 时不解析 JSON，message 按纯文本截断", async () => {
    const injected = '<script>alert(1)</script><div>{"token":"should-not-parse"}</div>';
    server.use(
      mswHttp.get("*/api/workbench/tasks", () =>
        new HttpResponse(injected, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      ),
    );
    const error = await http.get("/workbench/tasks").catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(200);
    expect(apiError.code).toBe(INVALID_CONTENT_TYPE);
    // 纯文本原样保留（不做 JSON.parse、不挑取字段），交给 React 默认转义。
    expect(apiError.message).toBe(injected);
    expect(Object.keys(apiError.detail as Record<string, unknown>)).toEqual(["contentType", "truncated"]);
    expect((apiError.detail as { truncated: boolean }).truncated).toBe(false);
  });

  it("非 JSON 响应体超过 200 字符时 message 截断且 detail.truncated 为 true", async () => {
    const long = "x".repeat(ERROR_PREVIEW_LIMIT + 50);
    server.use(
      mswHttp.get("*/api/workbench/tasks", () =>
        new HttpResponse(long, { headers: { "content-type": "text/plain" } }),
      ),
    );
    const error = (await http.get("/workbench/tasks").catch((reason: unknown) => reason)) as ApiError;
    expect(error.code).toBe(INVALID_CONTENT_TYPE);
    expect(error.message).toHaveLength(ERROR_PREVIEW_LIMIT);
    expect((error.detail as { truncated: boolean }).truncated).toBe(true);
  });

  it("isJsonContentType 只接受 application/json 与 +json 子类型", () => {
    expect(isJsonContentType("application/json")).toBe(true);
    expect(isJsonContentType("Application/JSON; charset=utf-8")).toBe(true);
    expect(isJsonContentType("application/problem+json")).toBe(true);
    expect(isJsonContentType("text/html")).toBe(false);
    expect(isJsonContentType("text/plain")).toBe(false);
    expect(isJsonContentType(null)).toBe(false);
  });
});

describe("请求头与运行时配置", () => {
  it("每次请求都带 Authorization、X-Site-Id 与 UUIDv4 的 X-Request-Id", async () => {
    let captured: Headers | null = null;
    server.use(
      mswHttp.get("*/api/workbench/tasks", ({ request }) => {
        captured = request.headers;
        return HttpResponse.json({ items: [], total: 0, page: 1, page_size: 20 });
      }),
    );
    configureAuth({ getToken: () => "token-from-login" });
    setCurrentSiteId("site-42");

    const response = await http.requestWithResponse<{ total: number }>("GET", "/workbench/tasks");

    const headers = captured as unknown as Headers;
    expect(headers.get("authorization")).toBe("Bearer token-from-login");
    expect(headers.get("x-site-id")).toBe("site-42");
    expect(isUuidV4(headers.get("x-request-id") ?? "")).toBe(true);
    expect(response.requestId).toBe(headers.get("x-request-id"));
  });

  it("运行时 apiBase 变化后立刻生效，无需重新构建", async () => {
    const urls: string[] = [];
    server.use(
      mswHttp.get("*/api/workbench/tasks", ({ request }) => {
        urls.push(request.url);
        return HttpResponse.json({ items: [] });
      }),
    );
    configureRuntime({ apiBase: "http://second-host.test/api/" });
    await http.get("/workbench/tasks");
    expect(urls[0]).toBe("http://second-host.test/api/workbench/tasks");
  });
});

describe("重试策略", () => {
  it("GET 返回 503 时共请求 3 次（首次 + 2 次重试）后抛错", async () => {
    let attempts = 0;
    server.use(
      mswHttp.get("*/api/workbench/tasks", () => {
        attempts += 1;
        return jsonResponse({ code: "SERVICE_UNAVAILABLE", message: "服务暂时不可用" }, 503);
      }),
    );
    const { events, stop } = collectEvents();
    const error = await http.get("/workbench/tasks").catch((reason: unknown) => reason);
    stop();

    expect(attempts).toBe(3);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503 });
    const serverErrors = events.filter((event) => event.type === "server-error");
    expect(serverErrors).toHaveLength(1);
    expect(serverErrors[0]).toMatchObject({ requestId: (error as ApiError).requestId, status: 503 });
  });

  it("POST 返回 503 时只请求 1 次，不重试", async () => {
    let attempts = 0;
    server.use(
      mswHttp.post("*/api/workbench/tasks", () => {
        attempts += 1;
        return jsonResponse({ code: "SERVICE_UNAVAILABLE", message: "服务暂时不可用" }, 503);
      }),
    );
    const error = await http.post("/workbench/tasks", { title: "x" }).catch((reason: unknown) => reason);
    expect(attempts).toBe(1);
    expect(error).toMatchObject({ status: 503 });
  });

  it("GET 返回 500 不在重试白名单内，只请求 1 次", async () => {
    let attempts = 0;
    server.use(
      mswHttp.get("*/api/workbench/tasks", () => {
        attempts += 1;
        return jsonResponse({ code: "INTERNAL_ERROR", message: "服务内部错误" }, 500);
      }),
    );
    await http.get("/workbench/tasks").catch(() => undefined);
    expect(attempts).toBe(1);
  });

  it("GET 网络错误重试 2 次后抛 NetworkError", async () => {
    vi.useFakeTimers();
    const fetchStub = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchStub);

    const promise = http.get("/workbench/tasks");
    const assertion = expect(promise).rejects.toBeInstanceOf(NetworkError);
    await vi.advanceTimersByTimeAsync(1_500);
    await assertion;
    expect(fetchStub).toHaveBeenCalledTimes(3);
  });

  it("POST 网络错误不重试，只请求 1 次", async () => {
    const fetchStub = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchStub);
    await expect(http.post("/workbench/tasks", { title: "x" })).rejects.toBeInstanceOf(NetworkError);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("重试退避为 300ms × 2^n：第 2 次在 300ms 后、第 3 次在再 600ms 后", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchStub = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new TypeError("Failed to fetch");
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal("fetch", fetchStub);

    const promise = http.get<{ ok: boolean }>("/workbench/tasks");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);

    await vi.advanceTimersByTimeAsync(299);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(calls).toBe(2);

    await vi.advanceTimersByTimeAsync(598);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(2);
    expect(calls).toBe(3);

    await expect(promise).resolves.toEqual({ ok: true });
    expect(retryDelayMs(0)).toBe(300);
    expect(retryDelayMs(1)).toBe(600);
    expect(retryDelayMs(2)).toBe(1_200);
  });

  it("isRetryableError 只对 GET 的网络错误与 502/503/504 返回 true", () => {
    const networkError = new NetworkError({ requestId: "r-1" });
    const badGateway = new ApiError({ status: 502, code: "BAD_GATEWAY", message: "网关错误", requestId: "r-2" });
    const unavailable = new ApiError({ status: 503, code: "UNAVAILABLE", message: "服务不可用", requestId: "r-3" });
    const gatewayTimeout = new ApiError({ status: 504, code: "TIMEOUT", message: "网关超时", requestId: "r-4" });
    const internal = new ApiError({ status: 500, code: "INTERNAL", message: "内部错误", requestId: "r-5" });
    const timeout = new TimeoutError({ timeoutMs: 15_000, requestId: "r-6" });

    expect(isRetryableError("GET", networkError)).toBe(true);
    expect(isRetryableError("GET", badGateway)).toBe(true);
    expect(isRetryableError("GET", unavailable)).toBe(true);
    expect(isRetryableError("GET", gatewayTimeout)).toBe(true);
    expect(isRetryableError("GET", internal)).toBe(false);
    expect(isRetryableError("GET", timeout)).toBe(false);
    expect(isRetryableError("POST", networkError)).toBe(false);
    expect(isRetryableError("POST", unavailable)).toBe(false);
  });
});

describe("超时与取消", () => {
  it("超过 15 秒抛 TimeoutError（假定时器）", async () => {
    vi.useFakeTimers();
    const fetchStub = abortablePendingFetch();
    vi.stubGlobal("fetch", fetchStub);

    const promise = http.get("/workbench/slow");
    const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1);
    await vi.advanceTimersByTimeAsync(2);
    await assertion;
    expect(fetchStub).toHaveBeenCalledTimes(1);

    const error = await promise.catch((reason: unknown) => reason);
    expect(error).toMatchObject({ name: "TimeoutError", timeoutMs: 15_000, code: "REQUEST_TIMEOUT" });
  });

  it("自定义 timeoutMs 生效，超时后不再重试", async () => {
    vi.useFakeTimers();
    const fetchStub = abortablePendingFetch();
    vi.stubGlobal("fetch", fetchStub);

    const promise = http.get("/workbench/slow", { timeoutMs: 5_000 });
    const assertion = expect(promise).rejects.toMatchObject({ timeoutMs: 5_000 });
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("cancelOnNavigate 的 GET 在路由切换时抛 RequestCancelledError", async () => {
    const fetchStub = abortablePendingFetch();
    vi.stubGlobal("fetch", fetchStub);
    const promise = http.get("/workbench/slow", { cancelOnNavigate: true, timeoutMs: 60_000 });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1));
    notifyRouteChange();
    await expect(promise).rejects.toMatchObject({ name: "RequestCancelledError", reason: "navigation" });
  });

  it("POST 不参与 cancelOnNavigate，路由切换后仍可完成", async () => {
    const deferred: { resolve: ((value: Response) => void) | null } = { resolve: null };
    const fetchStub = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchStub);

    const promise = http.post<{ ok: boolean }>("/workbench/tasks", { title: "x" });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1));
    notifyRouteChange();
    deferred.resolve?.(jsonResponse({ ok: true }));
    await expect(promise).resolves.toEqual({ ok: true });
  });

  it("调用方 signal 取消时 reason 为 caller", async () => {
    vi.stubGlobal("fetch", abortablePendingFetch());
    const controller = new AbortController();
    const fetchStub = vi.mocked(fetch);
    const promise = http.get("/workbench/slow", { signal: controller.signal, timeoutMs: 60_000 });
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(RequestCancelledError);
    await expect(promise).rejects.toMatchObject({ reason: "caller" });
  });
});

describe("鉴权与状态码全局处理", () => {
  it("401 触发一次刷新与登录模块回调，且不自动重放请求", async () => {
    let attempts = 0;
    let observedSite: string | null = null;
    server.use(
      mswHttp.get("*/api/workbench/tasks", ({ request }) => {
        attempts += 1;
        observedSite = request.headers.get("authorization");
        return jsonResponse({ code: "UNAUTHORIZED", message: "登录状态已失效" }, 401);
      }),
    );
    const refresh = vi.fn(async () => "new-token");
    const onUnauthorized = vi.fn();
    configureAuth({ getToken: () => "expired-token", refresh, onUnauthorized });
    const { events, stop } = collectEvents();

    const error = await http.get("/workbench/tasks").catch((reason: unknown) => reason);
    stop();

    expect(error).toMatchObject({ status: 401 });
    expect(attempts).toBe(1);
    expect(observedSite).toBe("Bearer expired-token");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(events.filter((event) => event.type === "unauthorized")).toHaveLength(1);
  });

  it("422 的 detail 归一到 ApiError.fieldErrors", async () => {
    server.use(
      mswHttp.post("*/api/workbench/validate", () =>
        jsonResponse(
          {
            code: "VALIDATION_ERROR",
            message: "参数校验失败",
            detail: [
              { loc: ["body", "email"], msg: "邮箱格式不正确" },
              { loc: ["body", "title"], msg: "标题不能为空" },
            ],
          },
          422,
        ),
      ),
    );
    const { events, stop } = collectEvents();
    const error = await http.post("/workbench/validate", { email: "bad" }).catch((reason: unknown) => reason);
    stop();

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).fieldErrors).toEqual({
      email: "邮箱格式不正确",
      title: "标题不能为空",
    });
    expect(events.filter((event) => event.type === "validation")).toHaveLength(1);
  });

  it("403 只发布 forbidden 事件，供全局提示使用", async () => {
    server.use(
      mswHttp.get("*/api/workbench/forbidden", () =>
        jsonResponse({ code: "FORBIDDEN", message: "无权限" }, 403),
      ),
    );
    const { events, stop } = collectEvents();
    const error = await http.get("/workbench/forbidden").catch((reason: unknown) => reason);
    stop();
    expect(error).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(events.filter((event) => event.type === "forbidden")).toHaveLength(1);
  });

  it("204 空响应解析为 undefined", async () => {
    server.use(
      mswHttp.delete("*/api/workbench/tasks", () => new HttpResponse(null, { status: 204 })),
    );
    await expect(http.del("/workbench/tasks")).resolves.toBeUndefined();
  });
});

describe("请求追踪", () => {
  it("连续 100 个请求的 X-Request-Id 互不相同且均为 UUIDv4", async () => {
    const ids: string[] = [];
    server.use(
      mswHttp.get("*/api/workbench/tasks", ({ request }) => {
        ids.push(request.headers.get("x-request-id") ?? "");
        return HttpResponse.json({ items: [], total: 0, page: 1, page_size: 20 });
      }),
    );

    for (let index = 0; index < 100; index += 1) {
      await http.get("/workbench/tasks");
    }

    expect(ids).toHaveLength(100);
    expect(new Set(ids).size).toBe(100);
    expect(ids.filter((id) => !isUuidV4(id))).toEqual([]);
  });
});

describe("buildRequestUrl", () => {
  it("拼接查询串、数组重复键并跳过 undefined", () => {
    expect(
      buildRequestUrl("https://example.test/api", "/tasks", {
        page: 2,
        tags: ["a b", "c"],
        active: true,
        empty: undefined,
      }),
    ).toBe("https://example.test/api/tasks?page=2&tags=a+b&tags=c&active=true");
  });

  it("绝对地址不拼 apiBase", () => {
    expect(buildRequestUrl("https://example.test/api", "https://other.test/ping")).toBe(
      "https://other.test/ping",
    );
  });
});
