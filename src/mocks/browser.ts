import { setupWorker } from "msw/browser";
import { handlers } from "./handlers";

/** 浏览器侧（开发演示）请求拦截器。 */
export const worker = setupWorker(...handlers);
