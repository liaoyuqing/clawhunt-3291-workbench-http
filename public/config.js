// 运行时配置：部署时由运维直接替换本文件即可切换后端地址与当前空间，无需重新构建前端产物。
// 前端代码通过 src/config/runtime.ts 读取 window.__APP_CONFIG__，并合入 VITE_* 环境变量与内置默认值。
window.__APP_CONFIG__ = {
  apiBase: "/api",
  siteId: "demo-site",
  timeoutMs: 15000,
};
