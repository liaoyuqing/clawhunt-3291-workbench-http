import { useSyncExternalStore } from "react";
import { Alert } from "tdesign-react";
import { getConnectivitySnapshot, subscribeConnectivity } from "../services/connectivity";

/** 断网横幅：offline 事件或请求层判定断网时出现，恢复在线后自动消失。 */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    subscribeConnectivity,
    getConnectivitySnapshot,
    getConnectivitySnapshot,
  );
  if (online) return null;
  return (
    <div className="offline-banner" role="status" data-testid="offline-banner">
      <Alert theme="warning" message="网络已断开，请检查网络连接，恢复后将自动消失" />
    </div>
  );
}
