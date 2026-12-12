// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "./queryClient";
import { useApiQuery } from "./useApiQuery";

interface TaskListPayload {
  items: Array<{ id: string; title: string }>;
  total: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createWrapper() {
  const client = createQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useApiQuery", () => {
  it("查询失败时由 Query 层按同策略重试，共 3 次请求后成功", async () => {
    let attempts = 0;
    const fetchStub = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        return jsonResponse({ code: "SERVICE_UNAVAILABLE", message: "服务暂时不可用" }, 503);
      }
      return jsonResponse({ items: [{ id: "task-1", title: "来自查询层的任务" }], total: 1 });
    });
    vi.stubGlobal("fetch", fetchStub);

    const { result } = renderHook(
      () => useApiQuery<TaskListPayload>({ queryKey: ["tasks"], path: "/workbench/tasks" }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true), { timeout: 8_000 });
    expect(attempts).toBe(3);
    expect(result.current.data?.items[0]?.title).toBe("来自查询层的任务");
  });

  it("4xx 不重试，只请求 1 次", async () => {
    let attempts = 0;
    const fetchStub = vi.fn(async () => {
      attempts += 1;
      return jsonResponse({ code: "FORBIDDEN", message: "无权限" }, 403);
    });
    vi.stubGlobal("fetch", fetchStub);

    const { result } = renderHook(
      () => useApiQuery({ queryKey: ["forbidden"], path: "/workbench/forbidden" }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(attempts).toBe(1);
  });
});
