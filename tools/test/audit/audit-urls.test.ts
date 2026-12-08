import { describe, expect, it } from "vitest";
import { auditTargets, toAuditUrl } from "../../audit/audit-urls.ts";

describe("toAuditUrl", () => {
  it("adds https to bare hosts and keeps explicit schemes", () => {
    expect(toAuditUrl("shop.example")).toBe("https://shop.example/");
    expect(toAuditUrl("http://shop.example/order")).toBe("http://shop.example/order");
  });
});

describe("auditTargets", () => {
  it("keeps same-origin pages once each, in order", () => {
    expect(auditTargets(["https://shop.example", "https://shop.example/order", "shop.example/order", "https://shop.example/"])).toEqual({
      urls: ["https://shop.example/", "https://shop.example/order"],
      skipped: [],
    });
  });

  it("reports pages on another origin instead of auditing them", () => {
    expect(auditTargets(["https://shop.example", "https://other.example/x", "http://shop.example/y"])).toEqual({
      urls: ["https://shop.example/"],
      skipped: ["https://other.example/x", "http://shop.example/y"],
    });
  });

  it("needs at least one URL", () => {
    expect(() => auditTargets([])).toThrow("Usage");
  });
});
