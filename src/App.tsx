import { useEffect, useState } from "react";
import { Button, Input, Tag } from "tdesign-react";
import { ApiFeedbackHost } from "./components/ApiFeedbackHost";
import { fetchTasks, TASK_PATH, type CreateTaskRequest, type TaskList, type WorkbenchTask } from "./api/workbench";
import { useApiMutation } from "./query/useApiMutation";
import { useApiQuery } from "./query/useApiQuery";
import { ApiError } from "./services/errors";
import { http } from "./services/http";
import { notifyRouteChange } from "./services/navigation";

const ROUTES = [
  { hash: "#/tasks", label: "任务列表" },
  { hash: "#/feedback", label: "错误处理演示" },
] as const;

const STATUS_LABEL: Record<string, string> = { todo: "待办", doing: "进行中", done: "已完成" };
const STATUS_THEME: Record<string, "default" | "primary" | "success"> = {
  todo: "default",
  doing: "primary",
  done: "success",
};

/** hash 路由；切换时通知请求层取消 cancelOnNavigate 的在途 GET。 */
function useHashRoute(): string {
  const [route, setRoute] = useState(() =>
    typeof window === "undefined" ? "#/tasks" : window.location.hash || "#/tasks",
  );

  useEffect(() => {
    const handleChange = () => {
      notifyRouteChange();
      setRoute(window.location.hash || "#/tasks");
    };
    window.addEventListener("hashchange", handleChange);
    return () => window.removeEventListener("hashchange", handleChange);
  }, []);

  return route.startsWith("#/feedback") ? "#/feedback" : "#/tasks";
}

function TasksPanel() {
  const [title, setTitle] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [typedSummary, setTypedSummary] = useState<string | null>(null);

  const tasksQuery = useApiQuery<TaskList>({
    queryKey: ["workbench", "tasks"],
    path: TASK_PATH,
  });
  const createTask = useApiMutation<WorkbenchTask, CreateTaskRequest>({
    path: TASK_PATH,
    invalidateQueryKeys: [["workbench", "tasks"]],
  });

  const tasks = tasksQuery.data?.items ?? [];

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setFormError("请输入任务标题");
      return;
    }
    setFormError(null);
    createTask.mutate({ title: trimmed }, { onSuccess: () => setTitle("") });
  };

  const loadWithGeneratedTypes = async () => {
    try {
      const list = await fetchTasks({ page: 1 });
      setTypedSummary(`生成类型调用成功：本页 ${list.items.length} 条 / 共 ${list.total} 条`);
    } catch (error) {
      setTypedSummary(error instanceof Error ? `生成类型调用失败：${error.message}` : "生成类型调用失败");
    }
  };

  return (
    <section className="panel">
      <h2>任务列表</h2>
      <p className="panel__hint">
        GET 走 useApiQuery（staleTime 30 秒、仅 GET 可重试）；新建走 useApiMutation（不重试）。
      </p>
      <div className="panel__row">
        <Input
          value={title}
          maxlength={120}
          placeholder="输入任务标题"
          onChange={(value) => setTitle(String(value))}
        />
        <Button theme="primary" loading={createTask.isPending} onClick={submit}>
          新建任务
        </Button>
        <Button variant="outline" onClick={() => void loadWithGeneratedTypes()}>
          用生成类型直接调用
        </Button>
      </div>
      {formError ? <p className="panel__error">{formError}</p> : null}
      {typedSummary ? <p className="panel__hint">{typedSummary}</p> : null}
      {tasksQuery.isPending ? <p>加载中…</p> : null}
      {tasksQuery.isError ? <p className="panel__error">加载失败：{tasksQuery.error.message}</p> : null}
      <ul className="task-list">
        {tasks.map((task) => (
          <li key={task.id} className="task-list__item">
            <span className="task-list__title">{task.title}</span>
            <Tag theme={STATUS_THEME[task.status] ?? "default"} variant="light">
              {STATUS_LABEL[task.status] ?? task.status}
            </Tag>
            <time className="task-list__time">{new Date(task.created_at).toLocaleString()}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FeedbackPanel() {
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [lastResult, setLastResult] = useState<string | null>(null);

  const trigger = (path: string) => {
    setLastResult(null);
    void http
      .get(path)
      .then(() => setLastResult(`${path} 请求成功`))
      .catch((error: unknown) => {
        if (error instanceof ApiError) {
          setLastResult(`${path} → HTTP ${error.status} / ${error.requestId}`);
        } else {
          setLastResult(`${path} → ${error instanceof Error ? error.message : "未知错误"}`);
        }
      });
  };

  const triggerValidation = async () => {
    setLastResult(null);
    setFieldErrors({});
    try {
      await http.post("/workbench/validate", { email: "not-an-email", title: "" });
    } catch (error) {
      if (error instanceof ApiError) {
        setFieldErrors(error.fieldErrors ?? {});
        setLastResult(`422 解析出 ${Object.keys(error.fieldErrors ?? {}).length} 个字段错误`);
      }
    }
  };

  return (
    <section className="panel">
      <h2>错误处理演示</h2>
      <p className="panel__hint">
        403 只提示「无权限」不跳转；5xx 提示并给出请求 ID 复制；422 只回填表单字段错误；401 交给登录态刷新。
      </p>
      <div className="panel__row panel__row--wrap">
        <Button variant="outline" onClick={() => trigger("/workbench/forbidden")}>触发 403</Button>
        <Button variant="outline" onClick={() => trigger("/workbench/server-error")}>触发 503</Button>
        <Button variant="outline" onClick={() => trigger("/workbench/unauthorized")}>触发 401</Button>
        <Button variant="outline" onClick={() => void triggerValidation()}>触发 422</Button>
        <Button variant="outline" onClick={() => trigger("/workbench/slow")}>触发超时（15 秒）</Button>
      </div>
      {lastResult ? <p className="panel__hint">{lastResult}</p> : null}
      {Object.keys(fieldErrors).length > 0 ? (
        <ul className="field-errors">
          {Object.entries(fieldErrors).map(([field, message]) => (
            <li key={field}>
              <code>{field}</code>：{message}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function App() {
  const route = useHashRoute();

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1>工作台 HTTP 请求层示例</h1>
          <p className="app-header__subtitle">React + TypeScript + TanStack Query + TDesign</p>
        </div>
        <nav className="app-nav">
          {ROUTES.map((item) => (
            <Button
              key={item.hash}
              variant={route === item.hash ? "base" : "text"}
              theme={route === item.hash ? "primary" : "default"}
              onClick={() => {
                window.location.hash = item.hash;
              }}
            >
              {item.label}
            </Button>
          ))}
        </nav>
      </header>
      <ApiFeedbackHost />
      <main className="app-main">{route === "#/feedback" ? <FeedbackPanel /> : <TasksPanel />}</main>
    </div>
  );
}
