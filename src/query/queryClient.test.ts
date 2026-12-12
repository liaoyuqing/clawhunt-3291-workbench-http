// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiError, NetworkError, TimeoutError } from "../services/errors";
import {
  QUERY_MAX_RETRIES,
  QUERY_STALE_TIME_MS,
  createQueryClient,
  queryRetry,
  queryRetryDelay,
} from "./queryClient";

function apiError(status: number): ApiError {
  return new ApiError({ status, code: `HTTP_${status}`, message: "错误", requestId: "r-1" });
}

describe("createQueryClient", () => {
  it("读请求 staleTime 为 30 秒，写请求不重试", () => {
    const client = createQueryClient();
    const options = client.getDefaultOptions();
    expect(options.queries?.staleTime).toBe(QUERY_STALE_TIME_MS);
    expect(QUERY_STALE_TIME_MS).toBe(30_000);
    expect(options.queries?.refetchOnWindowFocus).toBe(false);
    expect(options.mutations?.retry).toBe(0);
  });
});

describe("queryRetry", () => {
  it("仅网络错误与 502/503/504 可重试，最多 2 次", () => {
    const networkError = new NetworkError({ requestId: "r-2" });
    expect(queryRetry(0, networkError)).toBe(true);
    expect(queryRetry(1, apiError(503))).toBe(true);
    expect(queryRetry(2, apiError(503))).toBe(false);
    expect(queryRetry(0, apiError(502))).toBe(true);
    expect(queryRetry(0, apiError(504))).toBe(true);
    expect(queryRetry(0, apiError(500))).toBe(false);
    expect(queryRetry(0, apiError(401))).toBe(false);
    expect(queryRetry(0, new TimeoutError({ timeoutMs: 15_000, requestId: "r-3" }))).toBe(false);
    expect(QUERY_MAX_RETRIES).toBe(2);
  });

  it("退避为 300ms × 2^n", () => {
    expect(queryRetryDelay(0)).toBe(300);
    expect(queryRetryDelay(1)).toBe(600);
  });
});
