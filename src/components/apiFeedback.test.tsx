// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFeedbackHost } from "./ApiFeedbackHost";
import { publishApiEvent } from "../services/apiEvents";

beforeEach(() => {
  window.location.hash = "#/tasks";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ApiFeedbackHost", () => {
  it("403 只弹出「无权限」，不改变当前路由", async () => {
    render(<ApiFeedbackHost />);

    await act(async () => {
      publishApiEvent({ type: "forbidden", requestId: "req-forbidden" });
    });

    expect(screen.getByText("无权限")).toBeTruthy();
    expect(window.location.hash).toBe("#/tasks");
  });

  it("5xx 展示请求 ID，并可复制到剪贴板", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<ApiFeedbackHost />);

    await act(async () => {
      publishApiEvent({
        type: "server-error",
        status: 503,
        requestId: "req-503",
        message: "服务暂时不可用",
      });
    });

    expect(screen.getByText(/服务器异常（HTTP 503）/)).toBeTruthy();
    expect(screen.getByText("req-503")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByText("复制请求 ID"));
    });

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("req-503"));
    expect(screen.getByText("已复制")).toBeTruthy();
  });

  it("401 提示登录状态失效", async () => {
    render(<ApiFeedbackHost />);
    await act(async () => {
      publishApiEvent({ type: "unauthorized", requestId: "req-401" });
    });
    expect(screen.getByText("登录状态已失效，请重新登录")).toBeTruthy();
  });

  it("422 字段错误不进全局提示", async () => {
    render(<ApiFeedbackHost />);
    await act(async () => {
      publishApiEvent({
        type: "validation",
        requestId: "req-422",
        fieldErrors: { email: "邮箱格式不正确" },
      });
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("断网横幅出现，恢复在线后自动消失", async () => {
    render(<ApiFeedbackHost />);

    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByTestId("offline-banner")).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(screen.queryByTestId("offline-banner")).toBeNull());
  });
});
