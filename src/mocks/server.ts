import { setupServer } from "msw/node";
import { handlers } from "./handlers";

/** Node 侧（vitest）请求拦截器。 */
export const server = setupServer(...handlers);
