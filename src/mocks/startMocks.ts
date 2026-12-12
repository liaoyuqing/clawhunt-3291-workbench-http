import { resetMockData } from "./handlers";

/**
 * 仅在无真实后端时按需启用：开发环境默认走 mock，
 * 宿主接入真实网关时把入口里的调用去掉即可。
 */
export async function startMocks(): Promise<void> {
  if (typeof window === "undefined") return;
  resetMockData();
  const { worker } = await import("./browser");
  await worker.start({ onUnhandledRequest: "warn", quiet: true });
}
