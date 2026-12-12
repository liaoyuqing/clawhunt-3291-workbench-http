// @vitest-environment node
/**
 * XSS 防护静态检查：全仓不允许把服务端文本当作 HTML 注入。
 * 用 Vite 的 ?raw 导入源码文本，避免引入 Node 类型；敏感词用拼接，防止检查脚本自身命中。
 */
import { describe, expect, it } from "vitest";

const HTML_INJECTION = "dangerously" + "SetInnerHTML";
const INNER_HTML_ASSIGNMENT = "innerHTML" + " =";
const SOURCES = import.meta.glob("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("XSS 防护", () => {
  it("全仓源码不含 dangerouslySetInnerHTML 与 innerHTML 赋值", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file]) => !file.endsWith("safety.test.ts"))
      .flatMap(([file, text]) => {
        const hits = [HTML_INJECTION, INNER_HTML_ASSIGNMENT].filter((needle) => text.includes(needle));
        return hits.length > 0 ? [`${file}: ${hits.join(", ")}`] : [];
      });
    expect(offenders).toEqual([]);
  });
});
