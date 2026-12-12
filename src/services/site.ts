/** 当前空间（site）上下文：切换空间时调用 setCurrentSiteId，后续请求自动带 X-Site-Id。 */
import { getRuntimeConfig } from "../config/runtime";

let currentSiteId: string | null = null;

export function setCurrentSiteId(siteId: string | null): void {
  const normalized = siteId?.trim() ?? "";
  currentSiteId = normalized || null;
}

export function getCurrentSiteId(): string | null {
  if (currentSiteId) return currentSiteId;
  const fallback = getRuntimeConfig().siteId;
  return fallback || null;
}

export function resetSite(): void {
  currentSiteId = null;
}
