import {
  useMutation,
  useQueryClient,
  type QueryKey,
  type UseMutationResult,
} from "@tanstack/react-query";
import { request, type HttpMethod } from "../services/http";

export interface UseApiMutationOptions<TVariables> {
  /** 写方法，默认 POST；PUT/PATCH/DELETE 同理，均不自动重试。 */
  method?: Extract<HttpMethod, "POST" | "PUT" | "PATCH" | "DELETE">;
  /** 路径，或由变量推导路径的函数（例如 /workbench/tasks/:id）。 */
  path: string | ((variables: TVariables) => string);
  /** 成功后失效的 Query 键，触发列表/详情自动刷新。 */
  invalidateQueryKeys?: QueryKey[];
  timeoutMs?: number;
  headers?: HeadersInit;
}

/**
 * 写请求封装：变量即请求体，成功后按 invalidateQueryKeys 失效缓存；
 * 不自动重试（POST/PUT/PATCH/DELETE 的约定与 http 层一致）。
 */
export function useApiMutation<TData = unknown, TVariables = void>(
  options: UseApiMutationOptions<TVariables>,
): UseMutationResult<TData, Error, TVariables> {
  const client = useQueryClient();
  const { method = "POST", path, invalidateQueryKeys, timeoutMs, headers } = options;

  return useMutation<TData, Error, TVariables>({
    mutationFn: (variables) => {
      const target = typeof path === "function" ? path(variables) : path;
      return request<TData>(method, target, {
        body: variables,
        timeoutMs,
        headers,
        retry: 0,
      });
    },
    onSuccess: async () => {
      if (!invalidateQueryKeys || invalidateQueryKeys.length === 0) return;
      await Promise.all(
        invalidateQueryKeys.map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
}
