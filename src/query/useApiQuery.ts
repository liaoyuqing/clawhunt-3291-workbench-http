import { useQuery, type QueryKey, type UseQueryResult } from "@tanstack/react-query";
import { request, type QueryParams } from "../services/http";
import { QUERY_STALE_TIME_MS, queryRetry, queryRetryDelay } from "./queryClient";

export interface UseApiQueryOptions {
  /** Query 缓存键，例如 ["workbench", "tasks", siteId]。 */
  queryKey: QueryKey;
  /** 相对 apiBase 的路径，例如 /workbench/tasks。 */
  path: string;
  query?: QueryParams;
  headers?: HeadersInit;
  enabled?: boolean;
  /** 覆盖默认 staleTime（30000 毫秒）。 */
  staleTime?: number;
  timeoutMs?: number;
  /** 默认 true：路由切换时取消未完成的 GET。 */
  cancelOnNavigate?: boolean;
  refetchInterval?: number | false;
}

/**
 * GET 查询封装：统一走 http 客户端（携带鉴权、追踪 ID、空间 ID、超时与取消），
 * 重试交给 TanStack Query（策略与 http 层一致，最多 2 次），避免双重重试。
 */
export function useApiQuery<TData = unknown>(
  options: UseApiQueryOptions,
): UseQueryResult<TData, Error> {
  const {
    queryKey,
    path,
    query,
    headers,
    enabled,
    staleTime = QUERY_STALE_TIME_MS,
    timeoutMs,
    cancelOnNavigate = true,
    refetchInterval,
  } = options;

  return useQuery<TData, Error>({
    queryKey,
    enabled,
    staleTime,
    retry: queryRetry,
    retryDelay: queryRetryDelay,
    refetchInterval,
    queryFn: ({ signal }) =>
      request<TData>("GET", path, {
        query,
        headers,
        timeoutMs,
        cancelOnNavigate,
        signal,
        // 传输层不重试，由 Query 层按同一策略重试，总数仍是最多 3 次请求。
        retry: 0,
      }),
  });
}
