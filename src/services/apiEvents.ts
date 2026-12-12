/**
 * 全局接口事件总线：请求层不直接弹提示，只发布归一后的事件，
 * 由 UI 层（ApiFeedbackHost）决定用 Toast、横幅还是表单错误来呈现。
 */
import type { FieldErrors } from "./errors";

export type ApiEvent =
  | { type: "unauthorized"; requestId: string; url?: string }
  | { type: "forbidden"; requestId: string; url?: string }
  | { type: "validation"; requestId: string; fieldErrors: FieldErrors; url?: string }
  | { type: "server-error"; status: number; requestId: string; message: string; url?: string }
  | { type: "network-error"; requestId: string; message: string; url?: string }
  | { type: "timeout"; requestId: string; timeoutMs: number; url?: string };

export type ApiEventListener = (event: ApiEvent) => void;

const listeners = new Set<ApiEventListener>();

export function subscribeApiEvents(listener: ApiEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishApiEvent(event: ApiEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // 单个订阅方异常不影响其他订阅方与请求链路。
    }
  }
}

export function clearApiEventListeners(): void {
  listeners.clear();
}
