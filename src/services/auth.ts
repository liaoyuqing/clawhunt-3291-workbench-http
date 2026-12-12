/**
 * 登录态对接点：宿主应用把自己的登录模块注册进来，
 * http 层只负责在 401 时触发一次刷新流程（并发 401 只刷新一次），不持有令牌存储细节。
 */
export type TokenProvider = () => string | null | Promise<string | null>;
export type TokenRefresher = () => string | null | Promise<string | null>;
export type UnauthorizedHandler = (requestId: string) => void;

interface AuthHandlers {
  getToken?: TokenProvider;
  refresh?: TokenRefresher;
  onUnauthorized?: UnauthorizedHandler;
}

const handlers: AuthHandlers = {};
let cachedToken: string | null = null;
let inflightRefresh: Promise<string | null> | null = null;

/** 注册登录态回调；重复调用会覆盖之前的实现（宿主只有一套登录模块）。 */
export function configureAuth(next: AuthHandlers): void {
  if (next.getToken !== undefined) handlers.getToken = next.getToken;
  if (next.refresh !== undefined) handlers.refresh = next.refresh;
  if (next.onUnauthorized !== undefined) handlers.onUnauthorized = next.onUnauthorized;
}

/** 读取当前访问令牌；未注册或未登录时返回 null（不带 Authorization 头）。 */
export async function resolveAccessToken(): Promise<string | null> {
  const provider = handlers.getToken;
  if (!provider) return cachedToken;
  try {
    const token = await provider();
    if (typeof token === "string" && token) {
      cachedToken = token;
      return token;
    }
  } catch {
    // 令牌读取失败按未登录处理，避免把异常抛进请求链路。
  }
  return cachedToken;
}

/**
 * 触发登录态刷新；同一时刻最多一个刷新在途，其余调用复用同一个 Promise。
 * 刷新失败返回 null（由登录模块决定是否跳转登录页）。
 */
export function refreshSession(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;
  const refresh = handlers.refresh;
  if (!refresh) return Promise.resolve(null);
  const run = (async (): Promise<string | null> => {
    try {
      const token = await refresh();
      if (typeof token === "string" && token) {
        cachedToken = token;
        return token;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();
  inflightRefresh = run;
  return run;
}

/** 通知登录模块：某个请求被判 401（刷新已尝试过）。 */
export function handleUnauthorized(requestId: string): void {
  handlers.onUnauthorized?.(requestId);
}

/** 清空登录态回调与缓存（测试或登出时使用）。 */
export function resetAuth(): void {
  delete handlers.getToken;
  delete handlers.refresh;
  delete handlers.onUnauthorized;
  cachedToken = null;
  inflightRefresh = null;
}
