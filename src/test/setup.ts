import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { server } from "../mocks/server";
import { resetRuntimeConfig } from "../config/runtime";
import { resetAuth } from "../services/auth";
import { resetConnectivity } from "../services/connectivity";
import { resetNavigation } from "../services/navigation";
import { resetSite } from "../services/site";
import { clearApiEventListeners } from "../services/apiEvents";

const hasDom = typeof window !== "undefined" && typeof document !== "undefined";

/** MSW 生命周期：node 环境与 jsdom 环境都会执行，测试全程拦截 fetch。 */
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

afterEach(async () => {
  server.resetHandlers();
  if (hasDom) {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    window.localStorage?.clear();
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRuntimeConfig();
  resetAuth();
  resetSite();
  resetConnectivity();
  resetNavigation();
  clearApiEventListeners();
});

afterAll(() => server.close());
