import { describe, expect, it } from "vitest";
import { classifyScript, libraryName, scriptSavePath } from "../../capture/script-catalog.ts";

const ORIGIN = "https://www.shop.org";
const role = (url: string, type = "script"): string => classifyScript(url, ORIGIN, type).role;

describe("classifyScript", () => {
  it.each([
    ["https://www.googletagmanager.com/gtm.js?id=GTM-X", "tag-manager"],
    ["https://www.googletagmanager.com/gtag/js?id=G-X", "analytics"],
    ["https://www.shop.org/_vercel/insights/script.js", "analytics"],
    ["https://connect.facebook.net/en_US/fbevents.js", "analytics"],
    ["https://widget.intercom.io/widget/abc", "chat"],
    ["https://js.stripe.com/v3/", "payments"],
    ["https://assets.calendly.com/assets/external/widget.js", "booking-forms"],
    ["https://maps.googleapis.com/maps/api/js", "embed"],
    ["https://use.typekit.net/abc.js", "fonts"],
    ["https://www.shop.org/_next/static/chunks/main.js", "framework-runtime"],
    ["https://www.shop.org/wp-includes/js/wp-embed.min.js", "framework-runtime"],
    ["https://code.jquery.com/jquery-3.6.0.min.js", "library"],
    ["https://www.shop.org/brand/app.js", "site-code"],
    ["https://www.shop.org/brand/hero-frame-player.mjs", "site-code"],
    ["https://www.youtube.com/iframe_api", "embed"],
    ["https://www.shop.org/brand/analytics.js", "analytics"],
    ["inline:home-01", "site-code"],
    ["https://cdn.other.net/widget.js", "library"],
  ])("%s -> %s", (url, expected) => {
    expect(role(url)).toBe(expected);
  });

  it("treats fetched data files as runtime data", () => {
    expect(role("https://www.shop.org/motion/frames.bin", "other")).toBe("runtime-data");
    expect(role("https://www.shop.org/api/items", "fetch")).toBe("runtime-data");
    expect(role("https://www.shop.org/data.json", "script")).toBe("site-code");
  });

  it("names libraries and gives advice", () => {
    const c = classifyScript("https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js", ORIGIN, "script");
    expect(c).toMatchObject({ role: "library", name: "gsap 3.12.2" });
    expect(c.advice).toMatch(/Rebuild the behaviour/);
    expect(classifyScript("not a url", ORIGIN, "script")).toMatchObject({ role: "library", name: "not a url" });
    expect(classifyScript("https://www.shop.org/m/frames.bin?v=2", ORIGIN, "other").name).toBe("frames.bin");
    expect(classifyScript("https://www.shop.org/js/app.js", ORIGIN, "script").name).toBe("app.js");
    expect(classifyScript("inline:home-01", ORIGIN, "script").name).toBe("inline script");
  });
});

describe("libraryName", () => {
  it.each([
    ["https://code.jquery.com/jquery-3.6.0.min.js", "jquery 3.6.0"],
    ["https://cdn.jsdelivr.net/npm/swiper@11.1.4/swiper-bundle.min.js", "swiper 11.1.4"],
    ["https://unpkg.com/htmx.org/dist/htmx.min.js", "htmx"],
    ["https://x.org/", null],
    ["not a url", null],
  ])("%s -> %s", (url, name) => {
    expect(libraryName(url)).toBe(name);
  });
});

describe("scriptSavePath", () => {
  it("mirrors the URL path and keeps real extensions", () => {
    expect(scriptSavePath("https://cdn.a.com/js/app.min.js?v=2", "script", "x")).toBe("cdn.a.com/js/app.min.js");
    expect(scriptSavePath("https://a.com/data/", "fetch", "{}")).toBe("a.com/data/index.json");
  });

  it("adds an extension from the content so a file never blocks a folder of the same name", () => {
    expect(scriptSavePath("https://linear.app/customers", "fetch", Buffer.from('  {"a":1}'))).toBe("linear.app/customers.json");
    expect(scriptSavePath("https://linear.app/customers/team", "fetch", "plain")).toBe("linear.app/customers/team.txt");
    expect(scriptSavePath("https://a.com/chunk", "script", "x")).toBe("a.com/chunk.js");
    expect(scriptSavePath("https://a.com/caf%C3%A9 x", "fetch", "[1]")).toBe("a.com/caf_C3_A9_20x.json");
    // Tracking URLs can pack hundreds of characters into one segment; the saved name must still fit.
    expect(scriptSavePath(`https://a.com/ddm/${"p=1;".repeat(100)}`, "fetch", "x").split("/").every((s) => Buffer.byteLength(s) <= 150)).toBe(true);
  });
});
