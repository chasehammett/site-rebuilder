import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyticsTag, fieldName, findForms, formName, formsScript, formsTag, netlifyFormsPage, parseAnalytics, parseForms, putInHead } from "../../ship/site-services.ts";

const PAGE = `<!doctype html><html><head><title>Contact</title></head><body>
<form role="search" action="/search"><input type="search" name="q"></form>
<form id="contact" class="c">
  <label>Name <input id="your-name" required></label>
  <input type="email" name="email" placeholder="Email">
  <input aria-label="Phone number">
  <select name="topic"><option>Repair</option><option>Rental</option></select>
  <label><input type="checkbox" name="news" value="yes"> News</label>
  <textarea name="message"></textarea>
  <input type="file" name="photo">
  <button>Send</button>
</form>
<form method="get" action="/find"><input name="sku"></form>
<form><input name="email"><button type="submit">Join</button></form>
</body></html>`;

describe("parsing the options", () => {
  it("accepts each provider's id and refuses anything else with a usable message", () => {
    expect(parseForms("netlify")).toEqual({ kind: "netlify" });
    expect(parseForms("formspree:xyzzyabc")).toEqual({ kind: "formspree", id: "xyzzyabc" });
    expect(() => parseForms("formspree:")).toThrow("--forms takes netlify or formspree:<form id>");
    expect(parseAnalytics("plausible:pa-gYyxvZhkMzdzXBAtSeSNz")).toEqual({ kind: "plausible", script: "https://plausible.io/js/pa-gYyxvZhkMzdzXBAtSeSNz.js" });
    expect(parseAnalytics("plausible:https://stats.example.com/js/pa-1.js")).toEqual({ kind: "plausible", script: "https://stats.example.com/js/pa-1.js" });
    expect(parseAnalytics("plausible:harborandpine.com")).toEqual({ kind: "plausible-domain", domain: "harborandpine.com" });
    expect(parseAnalytics("umami:b59e9c65-ae32-47f1-8400-119fcf4861c4")).toEqual({ kind: "umami", id: "b59e9c65-ae32-47f1-8400-119fcf4861c4", script: "https://cloud.umami.is/script.js" });
    expect(parseAnalytics("umami:b59e9c65-ae32-47f1-8400-119fcf4861c4@https://stats.example.com/script.js").kind).toBe("umami");
    expect(parseAnalytics("cloudflare:42e216b9090a459384a1c891dce9eecd")).toEqual({ kind: "cloudflare", token: "42e216b9090a459384a1c891dce9eecd" });
    expect(parseAnalytics("vercel")).toEqual({ kind: "vercel" });
    for (const bad of ["umami:short", "cloudflare:nothex", "vercel:x", "google:UA-1", "plausible:"]) expect(() => parseAnalytics(bad)).toThrow("--analytics takes");
  });
});

describe("analytics snippets", () => {
  it("uses each provider's documented snippet and replaces an earlier one instead of adding a second", () => {
    expect(analyticsTag({ kind: "plausible", script: "https://plausible.io/js/pa-1.js" })).toContain('<script async src="https://plausible.io/js/pa-1.js"></script><script>window.plausible=');
    expect(analyticsTag({ kind: "plausible-domain", domain: "a.com" })).toContain('data-domain="a.com" src="https://plausible.io/js/script.js"');
    expect(analyticsTag({ kind: "umami", id: "u-1", script: "https://cloud.umami.is/script.js" })).toContain('src="https://cloud.umami.is/script.js" data-website-id="u-1"');
    expect(analyticsTag({ kind: "cloudflare", token: "t1" })).toContain(`data-cf-beacon='{"token": "t1"}'`);
    expect(analyticsTag({ kind: "vercel" })).toContain('<script defer src="/_vercel/insights/script.js"></script>');
    const once = putInHead(PAGE, "analytics", analyticsTag({ kind: "vercel" }));
    const twice = putInHead(once, "analytics", analyticsTag({ kind: "cloudflare", token: "t1" }));
    expect(twice.match(/ship:analytics -->/g)).toHaveLength(2); // one opening, one closing marker
    expect(twice).not.toContain("_vercel");
    expect(twice.indexOf("cloudflareinsights")).toBeLessThan(twice.indexOf("</head>"));
    expect(putInHead("<p>fragment</p>", "analytics", "x")).toBe("<p>fragment</p>");
  });
});

describe("finding forms", () => {
  it("skips search and GET forms, names forms and fields the way the browser script will", () => {
    expect(findForms(PAGE, "contact.html")).toEqual([
      { name: "contact", fields: ["your-name", "email", "phone-number", "topic", "news", "message"], page: "contact.html" },
      { name: "form-4", fields: ["email"], page: "contact.html" },
    ]);
    expect(formName('<form aria-label="Book a rental">', 1)).toBe("book-a-rental");
    expect(fieldName("<input type=text>")).toBeNull();
    expect(findForms("<form><button>Go</button></form>", "x.html")).toEqual([]);
  });

  it("writes one hidden Netlify form per name with every field used under it", () => {
    const page = netlifyFormsPage([
      { name: "contact", fields: ["email"], page: "a.html" },
      { name: "contact", fields: ["email", "phone"], page: "b.html" },
    ]);
    expect(page.match(/<form /g)).toHaveLength(1);
    expect(page).toContain('<form name="contact" data-netlify="true" netlify-honeypot="bot-field" hidden>');
    expect(page).toContain('<input type="hidden" name="form-name" value="contact">');
    expect(page).toContain('<input name="phone">');
    expect(formsTag()).toContain('src="/_ship/forms.js"');
  });
});

describe("the forms script in a browser", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(async () => { await browser.close(); });

  const run = async (script: string, status: number) => {
    const page = await browser.newPage();
    const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
    await page.route("https://harbor.test/**", (route) => {
      const url = route.request().url();
      if (url.endsWith("/_ship/forms.js")) return route.fulfill({ contentType: "text/javascript", body: script });
      if (route.request().method() === "POST") {
        sent.push({ url, headers: route.request().headers(), body: route.request().postData() ?? "" });
        return route.fulfill({ status, body: "{}" });
      }
      return route.fulfill({ contentType: "text/html", body: putInHead(PAGE, "forms", formsTag()) });
    });
    await page.route("https://formspree.io/**", (route) => {
      sent.push({ url: route.request().url(), headers: route.request().headers(), body: route.request().postData() ?? "" });
      return route.fulfill({ status, contentType: "application/json", body: "{}", headers: { "access-control-allow-origin": "*" } });
    });
    await page.goto("https://harbor.test/contact");
    await page.waitForSelector("#contact [data-ship-trap]", { state: "attached" });
    await page.fill("#your-name", "Kai");
    await page.fill("[name=email] >> nth=0", "kai@example.com");
    await page.fill("[aria-label='Phone number']", "808");
    await page.check("[name=news]");
    await page.fill("textarea", "Need a key cut");
    await page.click("#contact button");
    const note = await page.waitForSelector("#contact [data-ship-status]");
    return { sent, note: await note.textContent(), url: page.url(), page };
  };

  it("posts to Netlify's registered file with the form name and every field, then thanks the visitor", async () => {
    const { sent, note, url, page } = await run(formsScript({ kind: "netlify" }), 200);
    expect(url).toBe("https://harbor.test/contact"); // no navigation
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://harbor.test/__forms.html");
    expect(sent[0].headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(sent[0].body))).toEqual({ "your-name": "Kai", email: "kai@example.com", "phone-number": "808", topic: "Repair", news: "yes", message: "Need a key cut", "form-name": "contact", "bot-field": "" });
    expect(note).toBe("Thanks, your message was sent.");
    expect(await page.inputValue("textarea")).toBe("");
    await page.close();
  });

  it("posts to Formspree as JSON-answering AJAX and says so plainly when it fails", async () => {
    const { sent, note, page } = await run(formsScript({ kind: "formspree", id: "xyzzyabc" }), 500);
    expect(sent[0].url).toBe("https://formspree.io/f/xyzzyabc");
    expect(sent[0].headers.accept).toBe("application/json");
    expect(sent[0].body).toContain("_gotcha");
    expect(note).toBe("Sorry, the message could not be sent. Please try again, or contact us another way.");
    expect(await page.inputValue("textarea")).toBe("Need a key cut"); // kept, so the visitor can retry
    await page.close();
  });
});
