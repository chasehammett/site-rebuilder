import { describe, expect, it } from "vitest";
import { withTimeLimit } from "../../shared/time-limit.ts";

describe("withTimeLimit", () => {
  it("returns the value when it arrives in time", async () => {
    expect(await withTimeLimit(Promise.resolve(5), 50, 0)).toBe(5);
  });

  it("returns the fallback when the promise never settles or fails", async () => {
    expect(await withTimeLimit(new Promise<number>(() => undefined), 20, -1)).toBe(-1);
    expect(await withTimeLimit(Promise.reject(new Error("x")), 50, -2)).toBe(-2);
  });
});
