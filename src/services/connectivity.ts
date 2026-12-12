/**
 * 联网状态：浏览器 online/offline 事件 + 请求层反馈共同维护，
 * 供顶部离线横幅订阅（useSyncExternalStore 读取布尔快照）。
 */
let online = true;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 订阅方异常不影响状态广播。
    }
  }
}

export function isOnline(): boolean {
  return online;
}

export function setOnline(next: boolean): void {
  if (online === next) return;
  online = next;
  emit();
}

export function getConnectivitySnapshot(): boolean {
  return online;
}

export function subscribeConnectivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 请求层探测到网络错误时调用（离线横幅立即出现）。 */
export function reportNetworkFailure(): void {
  setOnline(false);
}

/** 任意请求成功即认为网络恢复（离线横幅自动消失）。 */
export function reportNetworkSuccess(): void {
  setOnline(true);
}

interface ConnectivityTarget {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

/** 绑定浏览器 online/offline 事件，返回解绑函数；应用入口或反馈组件挂载时调用一次。 */
export function initConnectivity(target?: ConnectivityTarget): () => void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) setOnline(false);
  const scope = target ?? (globalThis as unknown as ConnectivityTarget);
  if (typeof scope.addEventListener !== "function") return () => {};
  const handleOnline = () => setOnline(true);
  const handleOffline = () => setOnline(false);
  scope.addEventListener("online", handleOnline);
  scope.addEventListener("offline", handleOffline);
  return () => {
    scope.removeEventListener("online", handleOnline);
    scope.removeEventListener("offline", handleOffline);
  };
}

export function resetConnectivity(): void {
  online = true;
  listeners.clear();
}
