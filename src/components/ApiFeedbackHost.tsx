import { useEffect, useState } from "react";
import { Button } from "tdesign-react";
import { subscribeApiEvents } from "../services/apiEvents";
import { copyText } from "../services/clipboard";
import { initConnectivity } from "../services/connectivity";
import { OfflineBanner } from "./OfflineBanner";

export type ApiNoticeKind = "forbidden" | "unauthorized" | "server-error" | "network-error" | "timeout";

export interface ApiNotice {
  id: number;
  kind: ApiNoticeKind;
  message: string;
  requestId?: string;
}

let noticeSequence = 0;

function noticeFromEvent(event: Parameters<Parameters<typeof subscribeApiEvents>[0]>[0]): ApiNotice | null {
  switch (event.type) {
    case "forbidden":
      // 403：只提示，不跳转（路由保持当前页面）。
      return { id: (noticeSequence += 1), kind: "forbidden", message: "无权限", requestId: event.requestId };
    case "unauthorized":
      return {
        id: (noticeSequence += 1),
        kind: "unauthorized",
        message: "登录状态已失效，请重新登录",
        requestId: event.requestId,
      };
    case "server-error":
      return {
        id: (noticeSequence += 1),
        kind: "server-error",
        message: `服务器异常（HTTP ${event.status}），请稍后重试`,
        requestId: event.requestId,
      };
    case "network-error":
      return { id: (noticeSequence += 1), kind: "network-error", message: "网络连接失败，请检查网络后重试" };
    case "timeout":
      return {
        id: (noticeSequence += 1),
        kind: "timeout",
        message: `请求超时（超过 ${event.timeoutMs} 毫秒），请稍后重试`,
      };
    default:
      // 422 字段错误由表单自行读取 ApiError.fieldErrors，不进全局提示。
      return null;
  }
}

const NOTICE_TTL_MS = 6_000;

/**
 * 全局反馈宿主：订阅请求层事件，呈现 403「无权限」、5xx（含「复制请求 ID」）、
 * 401 登录失效、断网横幅与超时提示；5xx 与 403 均不改变当前路由。
 */
export function ApiFeedbackHost() {
  const [notices, setNotices] = useState<ApiNotice[]>([]);
  const [copiedRequestId, setCopiedRequestId] = useState<string | null>(null);

  useEffect(() => initConnectivity(), []);

  useEffect(
    () =>
      subscribeApiEvents((event) => {
        const notice = noticeFromEvent(event);
        if (notice) setNotices((previous) => [...previous, notice]);
      }),
    [],
  );

  useEffect(() => {
    if (notices.length === 0) return;
    const timer = setTimeout(() => setNotices((previous) => previous.slice(1)), NOTICE_TTL_MS);
    return () => clearTimeout(timer);
  }, [notices]);

  const copyRequestId = async (requestId: string) => {
    const copied = await copyText(requestId);
    if (copied) setCopiedRequestId(requestId);
  };

  return (
    <>
      <OfflineBanner />
      <div className="api-notice-stack" aria-live="polite">
        {notices.map((notice) => (
          <div key={notice.id} className={`api-notice api-notice--${notice.kind}`} role="alert">
            <span className="api-notice__text">{notice.message}</span>
            {notice.requestId ? <code className="api-notice__request-id">{notice.requestId}</code> : null}
            {notice.kind === "server-error" && notice.requestId ? (
              <Button
                size="small"
                variant="text"
                theme="primary"
                onClick={() => void copyRequestId(notice.requestId as string)}
              >
                {copiedRequestId === notice.requestId ? "已复制" : "复制请求 ID"}
              </Button>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}
