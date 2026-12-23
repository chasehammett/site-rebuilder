import { describe, expect, it } from "vitest";
import { conversionChecks, firstScreenChecks, phonesIn, streetIn } from "../../audit/checks/conversion.ts";
import { goodPage } from "../fixtures/page-facts.ts";

const HOME = "https://shop.example.org/";
const ids = (issues: { id: string }[]) => issues.map((i) => i.id);

describe("phone and address detection", () => {
  it("finds numbers written for people, not years, prices or order numbers", () => {
    expect(phonesIn("Call (808) 879-1234 or 808.879.1235, +44 20 7946 0958. Since 1998, $1,299, order 20261223.")).toEqual(["(808) 879-1234", "808.879.1235", "+44 20 7946 0958"]);
    expect(streetIn("Find us at 14 Dockside Lane, Harbor Point")).toBe("14 Dockside Lane");
    expect(streetIn("Open 7 days a week")).toBeNull();
  });
});

describe("firstScreenChecks", () => {
  it("passes a home page with a button or an action link before scrolling", () => {
    expect(firstScreenChecks(goodPage({ url: HOME }))).toEqual([]);
    expect(firstScreenChecks(goodPage({ url: HOME, firstScreen: [{ name: "Book a table", href: "/book", buttonLike: false }] }))).toEqual([]);
    expect(firstScreenChecks(goodPage({ url: HOME, firstScreen: [{ name: "", href: "tel:+18088791234", buttonLike: false }] }))).toEqual([]);
  });

  it("flags a home page whose first screen only has plain navigation, and ignores inner pages", () => {
    const nav = [{ name: "Services", href: "/services", buttonLike: false }, { name: "About", href: "/about", buttonLike: false }];
    const [found] = firstScreenChecks(goodPage({ url: HOME, viewport: "mobile", firstScreen: nav }));
    expect(found.id).toBe("conversion/no-first-screen-action");
    expect(found.where).toEqual(['/ at mobile: only "Services", "About"']);
    expect(firstScreenChecks(goodPage({ url: HOME, firstScreen: [] }))[0].where).toEqual(["/ at desktop: no links or buttons"]);
    expect(firstScreenChecks(goodPage({ url: "https://shop.example.org/privacy/", firstScreen: nav }))).toEqual([]);
  });
});

describe("conversionChecks", () => {
  it("passes a page with a contact link, tappable phone and marked-up details", () => {
    const links = [{ href: "tel:+18088791234", rawHref: "tel:+18088791234", name: "(808) 879-1234" }];
    expect(conversionChecks(goodPage({ url: HOME, links, bodyText: "Call (808) 879-1234. 14 Dockside Lane" }))).toEqual([]);
  });

  it("flags a phone number that is plain text", () => {
    const issues = conversionChecks(goodPage({ bodyText: "Call us: (808) 879-1234" }));
    expect(ids(issues)).toEqual(["conversion/phone-not-tappable"]);
    expect(issues[0].where).toEqual(["/about/: (808) 879-1234"]);
  });

  it("flags a page with no phone link, email link, form or contact link", () => {
    const page = goodPage({ links: [{ href: "https://shop.example.org/", rawHref: "/", name: "Home" }], forms: [{ action: "/search", method: "get" }] });
    expect(ids(conversionChecks(page))).toEqual(["conversion/no-contact-path"]);
    expect(conversionChecks({ ...page, links: [...page.links, { href: "mailto:hi@shop.example.org", rawHref: "mailto:hi@shop.example.org", name: "Email" }] })).toEqual([]);
    expect(conversionChecks({ ...page, forms: [{ action: "/api/contact", method: "post" }] })).toEqual([]);
  });

  it("flags a home page that shows an address or phone that JSON-LD does not describe", () => {
    const shown = { url: HOME, bodyText: "14 Dockside Lane, Harbor Point. Call (808) 879-1234", links: [{ href: "tel:+18088791234", rawHref: "tel:+18088791234", name: "Call" }] };
    const none = conversionChecks(goodPage({ ...shown, structuredData: { types: [], hasAddress: false, hasPhone: false } }));
    expect(ids(none)).toEqual(["conversion/local-details-unmarked"]);
    expect(none[0].title).toBe("Business address and telephone not in structured data");
    expect(none[0].where).toEqual(['/: shows address "14 Dockside Lane" and phone (808) 879-1234; no JSON-LD']);
    const half = conversionChecks(goodPage({ ...shown, structuredData: { types: ["Organization"], hasAddress: true, hasPhone: false } }));
    expect(half[0].title).toBe("Business telephone not in structured data");
    expect(half[0].where[0]).toContain("JSON-LD has Organization");
    expect(conversionChecks(goodPage({ ...shown, url: "https://shop.example.org/about/", structuredData: { types: [], hasAddress: false, hasPhone: false } }))).toEqual([]);
  });
});
