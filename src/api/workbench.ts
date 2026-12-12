import type { components, paths } from "../services/generated/api-types";
import { http } from "../services/http";

/** 生成产物里已有的类型，直接复用，改后端契约后重新 pnpm gen:api 即可发现不匹配。 */
export type WorkbenchTask = components["schemas"]["Task"];
export type TaskList = components["schemas"]["TaskList"];
export type CreateTaskRequest = components["schemas"]["TaskCreate"];

/** 编译期断言：/workbench/tasks 的 get 操作确实存在于生成的 paths 上。 */
export type ListTasksOperation = paths["/workbench/tasks"]["get"];

export const TASK_PATH = "/workbench/tasks";

export function taskDetailPath(taskId: string): string {
  return `/workbench/tasks/${encodeURIComponent(taskId)}`;
}

export async function fetchTasks(params: {
  page?: number;
  page_size?: number;
  keyword?: string;
} = {}): Promise<TaskList> {
  return http.get<TaskList>(TASK_PATH, { query: params });
}

export async function createTask(input: CreateTaskRequest): Promise<WorkbenchTask> {
  return http.post<WorkbenchTask>(TASK_PATH, input);
}

export async function fetchTask(taskId: string): Promise<WorkbenchTask> {
  return http.get<WorkbenchTask>(taskDetailPath(taskId));
}
