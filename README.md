# 工作台统一 HTTP 请求层（React + TypeScript）

一套可直接挂进工作台前端的请求层：统一基础地址、请求追踪、超时、取消、重试、错误归一、
全局错误反馈与 TanStack Query 集成，并附带一个可运行的 Vite 宿主工程和 MSW 演示。

## 能力

- 运行时配置 `apiBase`：改 `public/config.js` 即可切换后端，无需重新构建；
- 每个请求自动带 `Authorization`、`X-Request-Id`（UUID v4，每次尝试独立生成）、`X-Site-Id`；
- 默认 15 秒超时（AbortController），超时抛 `TimeoutError`，与调用方取消区分；
- GET 可标记 `cancelOnNavigate`，路由切换时自动取消在途请求；
- 仅 GET 的网络错误与 502/503/504 自动重试，最多 2 次，退避 300ms × 2^n；POST/PUT/PATCH/DELETE 一律不重试；
- 非 2xx 统一归一为 `ApiError{status, code, message, detail, requestId}`；422 额外归一 `fieldErrors`；
- 全局处理：401 交给登录态刷新流程、403 提示「无权限」不跳转、5xx 提示并支持「复制请求 ID」、断网顶部横幅自动消失；
- TanStack Query：`staleTime` 30 秒、重试策略与请求层一致、`useApiQuery` / `useApiMutation` 开箱即用；
- `pnpm gen:api` 基于示例 OpenAPI 契约生成 TypeScript 类型，示例业务模块直接复用生成类型。

## 目录结构

```text
src/
  config/runtime.ts        运行时配置（默认值 → VITE_* → window.__APP_CONFIG__）
  services/http.ts         请求层核心：URL 拼接、请求头、超时、重试、全局处理
  services/errors.ts       错误类型与 422 字段错误归一
  services/requestId.ts    UUID v4 生成
  services/auth.ts         登录态：取 token、单飞刷新、401 回调
  services/site.ts         当前空间 X-Site-Id
  services/navigation.ts   路由切换信号（cancelOnNavigate）
  services/connectivity.ts 在线/离线状态与断网判定
  services/apiEvents.ts    全局事件总线（401/403/422/5xx/断网/超时）
  components/              OfflineBanner、ApiFeedbackHost 全局反馈
  query/                   QueryClient 默认值、useApiQuery、useApiMutation
  api/workbench.ts         使用生成类型的示例接口模块
  mocks/                   MSW handlers（测试与演示共用）
openapi/sample.openapi.json 示例契约（gen:api 的输入）
pnpm-workspace.yaml     pnpm 11 安装策略（strictDepBuilds: false）
src/services/generated/api-types.ts  gen:api 产物（已随仓库提交）
evidence/                  真实命令输出与退出码
```

## 快速开始

```bash
pnpm install
pnpm dev        # 开发预览（开发环境默认挂载 MSW 演示数据）
pnpm typecheck  # tsc --noEmit
pnpm test       # vitest run（38 个用例）
pnpm build      # typecheck + vite build
pnpm gen:api    # openapi-typescript 生成 src/services/generated/api-types.ts
```

Node.js >= 20.19，包管理器用 pnpm（仓库带 `pnpm-lock.yaml` 与 `packageManager` 字段）。
复现安装用 `pnpm install --frozen-lockfile`：

- pnpm 11 默认把「忽略依赖构建脚本」判为安装失败（`ERR_PNPM_IGNORED_BUILDS`，esbuild/msw 的 postinstall 在本工程不需要）；
- 仓库根目录的 `pnpm-workspace.yaml` 已设 `strictDepBuilds: false`，干净环境安装退出码为 0，只会打印一条忽略构建的提示。

## 运行时配置

`index.html` 在入口脚本之前引入 `/config.js`：

```js
window.__APP_CONFIG__ = {
  apiBase: "/api",
  siteId: "demo-site",
  timeoutMs: 15000,
};
```

解析顺序：内置默认值 → 构建期 `VITE_API_BASE` / `VITE_SITE_ID` / `VITE_TIMEOUT_MS` → 运行时 `window.__APP_CONFIG__`。
同一份构建产物可以在不同环境指向不同网关，部署时只改 `config.js`。

## 错误模型与全局处理

| 场景 | 请求层行为 | UI 呈现 |
| --- | --- | --- |
| 401 | 触发一次登录态刷新（并发请求共享同一个刷新 Promise），不自动重放请求 | 「登录状态已失效，请重新登录」 |
| 403 | 发布 forbidden 事件 | 「无权限」，保持当前路由 |
| 422 | `detail` 归一为 `{字段: 提示}` | 不进全局提示，由表单读取 `ApiError.fieldErrors` |
| 5xx（重试耗尽后） | 发布 server-error 事件，只发一次 | 提示 + 展示请求 ID + 「复制请求 ID」 |
| 断网 | 发布 network-error 事件并标记离线 | 顶部横幅，恢复在线后自动消失 |
| 超时 | 抛 `TimeoutError`，发布 timeout 事件 | 「请求超时（超过 15000 毫秒）」 |
| 路由切换 | GET 抛 `RequestCancelledError{reason: "navigation"}` | 不提示 |

错误响应体约定为 `{code, message, detail}`；非 JSON 响应会退化为 `HTTP_<status>` 与状态码默认文案。

## 重试策略

- 触发条件：仅 GET，且错误为网络错误或 HTTP 502/503/504；
- 次数：首次 + 2 次重试，共 3 次请求；
- 退避：300ms、600ms（300ms × 2^n）；
- 幂等写请求不重试；超时不重试；
- TanStack Query 层复用同一判定（`queryRetry` / `queryRetryDelay`），`useApiQuery` 调请求层时显式传 `retry: 0`，
  由 Query 层统一重试，避免「3 次 × 3 次」叠成 9 次请求。

## 代码生成

`openapi/sample.openapi.json` 覆盖任务列表、创建任务、任务详情三个接口。执行 `pnpm gen:api` 后：

- `src/services/generated/api-types.ts` 由 openapi-typescript 7.10.1 生成并入库；
- `src/api/workbench.ts` 从生成产物取出 `components["schemas"]["Task"]` 等类型约束请求函数，
  并用 `paths["/workbench/tasks"]["get"]` 做编译期断言；
- 后端契约变化后重新生成即可在类型检查阶段暴露不兼容。

## 测试

`pnpm test` 覆盖：重试次数与退避、15 秒超时（假定时器）、路由取消、401/403/422/5xx 全局处理、
204 空响应、UUID v4 唯一性、Query 层重试与缓存策略、全局反馈组件与断网横幅。
`pnpm run test:coverage` 输出 v8 覆盖率（当前语句覆盖 87.5%，请求层 96.55%）。

## 说明与边界

- 401 只刷新登录态并通知登录模块，不自动重放原请求，避免把非幂等请求静默重发；需要重放可在登录模块里显式重试；
- 5xx 的全局提示只在重试耗尽后发布一次；
- MSW 演示数据仅在开发入口按需挂载，接入真实网关时删除入口里的 `startMocks` 调用即可；
- 提交的 `evidence/` 是真实命令输出（已去掉终端颜色码与本机绝对路径）。
