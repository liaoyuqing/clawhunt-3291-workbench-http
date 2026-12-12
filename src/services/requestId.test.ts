// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRequestId, isUuidV4 } from "./requestId";

describe("createRequestId", () => {
  it("生成的 1000 个请求 ID 互不相同", () => {
    const ids = new Set<string>();
    for (let index = 0; index < 1000; index += 1) {
      ids.add(createRequestId());
    }
    expect(ids.size).toBe(1000);
  });

  it("生成的请求 ID 均符合 UUIDv4 规范", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(isUuidV4(createRequestId())).toBe(true);
    }
  });
});

describe("isUuidV4", () => {
  it("接受合法 v4，拒绝其他版本与随意字符串", () => {
    expect(isUuidV4("3f2b6c1e-9a4d-4c8e-9f1a-2b3c4d5e6f70")).toBe(true);
    expect(isUuidV4("3F2B6C1E-9A4D-4C8E-9F1A-2B3C4D5E6F70")).toBe(true);
    expect(isUuidV4("6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe(false);
    expect(isUuidV4("not-a-uuid")).toBe(false);
    expect(isUuidV4("")).toBe(false);
  });
});
