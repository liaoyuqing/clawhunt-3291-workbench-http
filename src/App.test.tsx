// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { configureRuntime } from "./config/runtime";
import { createQueryClient } from "./query/queryClient";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("App", () => {
  it("挂载后通过 useApiQuery 拉取并渲染任务列表", async () => {
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        items: [
          { id: "task-1", title: "整理本周客户回访记录", status: "todo", site_id: "demo-site", created_at: "2026-01-05T09:00:00Z" },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      }),
    );
    vi.stubGlobal("fetch", fetchStub);
    // 模拟 public/config.js 注入的运行时配置。
    configureRuntime({ apiBase: "/api", siteId: "demo-site", timeoutMs: 15_000 });

    render(
      <QueryClientProvider client={createQueryClient()}>
        <App />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("整理本周客户回访记录")).toBeTruthy();
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const requestInit = fetchStub.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(new Headers(requestInit?.headers).get("x-site-id")).toBe("demo-site");
  });
});
