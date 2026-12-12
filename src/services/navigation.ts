/**
 * 路由切换信号：路由层每次切换时调用 notifyRouteChange()，
 * 标记了 cancelOnNavigate 的 GET 请求会随旧信号一起被取消，避免给已离开的页面回填数据。
 */
let navigationController = new AbortController();
const routeListeners = new Set<() => void>();

export function getNavigationSignal(): AbortSignal {
  return navigationController.signal;
}

export function notifyRouteChange(): void {
  const previous = navigationController;
  navigationController = new AbortController();
  if (!previous.signal.aborted) previous.abort();
  for (const listener of [...routeListeners]) {
    try {
      listener();
    } catch {
      // 单个监听器失败不影响路由切换本身。
    }
  }
}

export function subscribeRouteChange(listener: () => void): () => void {
  routeListeners.add(listener);
  return () => {
    routeListeners.delete(listener);
  };
}

export function resetNavigation(): void {
  navigationController = new AbortController();
  routeListeners.clear();
}
