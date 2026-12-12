/**
 * TanStack Query 默认策略：staleTime 30 秒；重试策略与 http 层一致
 * （仅网络错误与 502/503/504，最多 2 次，退避 300ms × 2^n）。
 *
 * 说明：useApiQuery 调用 http 时显式传 retry: 0，由 Query 层统一负责重试，
 * 避免「传输层 3 次 × Query 层 3 次 = 9 次」的叠加重试；两者策略与次数保持一致。
 */
import { QueryClient } from "@tanstack/react-query";
import { isRetryableError } from "../services/http";

export const QUERY_STALE_TIME_MS = 30_000;
export const QUERY_MAX_RETRIES = 2;
export const QUERY_RETRY_BASE_DELAY_MS = 300;

/** Query 重试判定：failureCount 从 0 开始，最多再重试 2 次（共 3 次请求）。 */
export function queryRetry(failureCount: number, error: unknown): boolean {
  return isRetryableError("GET", error) && failureCount < QUERY_MAX_RETRIES;
}

/** Query 重试退避：300ms、600ms。 */
export function queryRetryDelay(attemptIndex: number): number {
  return QUERY_RETRY_BASE_DELAY_MS * 2 ** attemptIndex;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: QUERY_STALE_TIME_MS,
        retry: queryRetry,
        retryDelay: queryRetryDelay,
        refetchOnWindowFocus: false,
      },
      mutations: {
        // 写请求不自动重试，与 http 层 POST/PUT/PATCH/DELETE 的约定一致。
        retry: 0,
      },
    },
  });
}

/** 应用级单例；测试可自行 createQueryClient() 隔离。 */
export const queryClient = createQueryClient();
