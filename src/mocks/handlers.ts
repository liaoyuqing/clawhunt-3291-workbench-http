import { HttpResponse, delay, http as mswHttp } from "msw";

export interface MockTask {
  id: string;
  title: string;
  status: "todo" | "doing" | "done";
  site_id: string;
  created_at: string;
}

const INITIAL_TASKS: MockTask[] = [
  { id: "task-1", title: "整理本周客户回访记录", status: "todo", site_id: "demo-site", created_at: "2026-01-05T09:00:00Z" },
  { id: "task-2", title: "复核报价单", status: "doing", site_id: "demo-site", created_at: "2026-01-06T02:30:00Z" },
  { id: "task-3", title: "归档工单", status: "done", site_id: "demo-site", created_at: "2026-01-07T11:15:00Z" },
];

let tasks: MockTask[] = [...INITIAL_TASKS];
let taskSequence = INITIAL_TASKS.length;

/** 每个测试文件或演示会话开始时重置内存数据。 */
export function resetMockData(): void {
  tasks = [...INITIAL_TASKS];
  taskSequence = INITIAL_TASKS.length;
}

const ERROR_HEADERS = { "content-type": "application/json" };

/** 演示与测试共用的一套 mock 接口，路径前缀 /api 与运行时默认 apiBase 对齐。 */
export const handlers = [
  mswHttp.get("*/api/workbench/tasks", ({ request }) => {
    const url = new URL(request.url);
    const keyword = url.searchParams.get("keyword")?.trim() ?? "";
    const filtered = keyword ? tasks.filter((task) => task.title.includes(keyword)) : tasks;
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("page_size") ?? "20");
    return HttpResponse.json({
      items: filtered,
      total: filtered.length,
      page: Number.isFinite(page) && page > 0 ? page : 1,
      page_size: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 20,
    });
  }),

  mswHttp.post("*/api/workbench/tasks", async ({ request }) => {
    const body = (await request.json()) as { title?: unknown };
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) {
      return HttpResponse.json(
        {
          code: "VALIDATION_ERROR",
          message: "参数校验失败",
          detail: [{ loc: ["body", "title"], msg: "标题不能为空", type: "value_error" }],
        },
        { status: 422, headers: ERROR_HEADERS },
      );
    }
    if (title.length > 120) {
      return HttpResponse.json(
        {
          code: "VALIDATION_ERROR",
          message: "参数校验失败",
          detail: [{ loc: ["body", "title"], msg: "标题不能超过 120 个字符", type: "value_error" }],
        },
        { status: 422, headers: ERROR_HEADERS },
      );
    }
    taskSequence += 1;
    const created: MockTask = {
      id: `task-${taskSequence}`,
      title,
      status: "todo",
      site_id: "demo-site",
      created_at: new Date().toISOString(),
    };
    tasks = [created, ...tasks];
    return HttpResponse.json(created, { status: 201 });
  }),

  mswHttp.get("*/api/workbench/tasks/:taskId", ({ params }) => {
    const task = tasks.find((item) => item.id === params.taskId);
    if (!task) {
      return HttpResponse.json(
        { code: "NOT_FOUND", message: "任务不存在", detail: null },
        { status: 404, headers: ERROR_HEADERS },
      );
    }
    return HttpResponse.json(task);
  }),

  // 永不响应，用于演示 15 秒超时。
  mswHttp.get("*/api/workbench/slow", async () => {
    await delay("infinite");
    return HttpResponse.json({ ok: true });
  }),

  // 503，用于演示 5xx 提示与「复制请求 ID」。
  mswHttp.get("*/api/workbench/server-error", () =>
    HttpResponse.json(
      { code: "SERVICE_UNAVAILABLE", message: "服务暂时不可用", detail: null },
      { status: 503, headers: ERROR_HEADERS },
    ),
  ),

  mswHttp.get("*/api/workbench/forbidden", () =>
    HttpResponse.json(
      { code: "FORBIDDEN", message: "无权限", detail: null },
      { status: 403, headers: ERROR_HEADERS },
    ),
  ),

  mswHttp.get("*/api/workbench/unauthorized", () =>
    HttpResponse.json(
      { code: "UNAUTHORIZED", message: "登录状态已失效", detail: null },
      { status: 401, headers: ERROR_HEADERS },
    ),
  ),

  mswHttp.post("*/api/workbench/validate", () =>
    HttpResponse.json(
      {
        code: "VALIDATION_ERROR",
        message: "参数校验失败",
        detail: [
          { loc: ["body", "email"], msg: "邮箱格式不正确", type: "value_error" },
          { loc: ["body", "title"], msg: "标题不能为空", type: "value_error" },
        ],
      },
      { status: 422, headers: ERROR_HEADERS },
    ),
  ),
];
