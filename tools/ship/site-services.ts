// `ship --forms` and `ship --analytics`: make a rebuilt site's forms deliver
// messages and count visitors, without a server. Pure: strings in, strings out.
//
// Forms are sent by a small script rather than by rewriting the form markup,
// so the same code works on plain HTML and on Next.js pages (where React owns
// the form and would undo markup changes). Netlify also needs a hidden copy
// of every form in a static file to register it at deploy time.

export type FormsProvider = { kind: "netlify" } | { kind: "formspree"; id: string };
export type Analytics =
  | { kind: "plausible"; script: string } // site-specific script (pa-....js), the current Plausible snippet
  | { kind: "plausible-domain"; domain: string } // older data-domain snippet
  | { kind: "umami"; id: string; script: string }
  | { kind: "cloudflare"; token: string }
  | { kind: "vercel" };

export const FORMS_FILE = "__forms.html";
export const FORMS_SCRIPT = "_ship/forms.js";

/** "netlify" or "formspree:<form id>". */
export function parseForms(value: string): FormsProvider {
  if (value === "netlify") return { kind: "netlify" };
  const m = /^formspree:([A-Za-z0-9]+)$/.exec(value);
  if (m) return { kind: "formspree", id: m[1] };
  throw new Error(`--forms takes netlify or formspree:<form id> (the id from https://formspree.io/f/<id>), not "${value}"`);
}

/** "plausible:<pa-id | script url | domain>", "umami:<website id>[@script url]", "cloudflare:<token>" or "vercel". */
export function parseAnalytics(value: string): Analytics {
  const [kind, ...rest] = value.split(":");
  const arg = rest.join(":");
  if (kind === "vercel" && !arg) return { kind: "vercel" };
  if (kind === "plausible" && /^pa-[\w-]+$/.test(arg)) return { kind: "plausible", script: `https://plausible.io/js/${arg}.js` };
  if (kind === "plausible" && /^https:\/\/\S+\.js$/.test(arg)) return { kind: "plausible", script: arg };
  if (kind === "plausible" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(arg)) return { kind: "plausible-domain", domain: arg };
  if (kind === "umami") {
    const [id, script = "https://cloud.umami.is/script.js"] = arg.split("@");
    if (/^[0-9a-f-]{36}$/i.test(id) && /^https:\/\/\S+$/.test(script)) return { kind: "umami", id, script };
  }
  if (kind === "cloudflare" && /^[0-9a-f]{32}$/i.test(arg)) return { kind: "cloudflare", token: arg };
  throw new Error(
    `--analytics takes plausible:<pa-id, script URL or domain>, umami:<website id>[@<script URL>], cloudflare:<32-character token> or vercel, not "${value}"`,
  );
}

const attr = (v: string): string => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The provider's own snippet, marked so a second ship replaces it instead of adding another. */
export function analyticsTag(a: Analytics): string {
  const body = (() => {
    switch (a.kind) {
      case "plausible":
        return `<script async src="${attr(a.script)}"></script><script>window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()</script>`;
      case "plausible-domain":
        return `<script defer data-domain="${attr(a.domain)}" src="https://plausible.io/js/script.js"></script>`;
      case "umami":
        return `<script defer src="${attr(a.script)}" data-website-id="${attr(a.id)}"></script>`;
      case "cloudflare":
        return `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${a.token}"}'></script>`;
      case "vercel":
        return `<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};</script><script defer src="/_vercel/insights/script.js"></script>`;
    }
  })();
  return `<!-- ship:analytics -->${body}<!-- /ship:analytics -->`;
}

const MARKED = (name: string): RegExp => new RegExp(`<!-- ship:${name} -->[\\s\\S]*?<!-- /ship:${name} -->`, "g");

/** Put a marked snippet at the end of <head>, replacing an earlier one of the same name. Without a <head>, the page is left alone. */
export function putInHead(html: string, name: string, snippet: string): string {
  const cleaned = html.replace(MARKED(name), "");
  const i = cleaned.search(/<\/head>/i);
  return i === -1 ? html : cleaned.slice(0, i) + snippet + cleaned.slice(i);
}

export interface FoundForm {
  name: string;
  fields: string[];
  page: string;
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const attrOf = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined);

/**
 * The name a field is sent under. The same rule runs in the browser (formsScript), so the copy
 * Netlify registers and what the page sends always agree: name, else id, else its label text.
 */
export function fieldName(tag: string): string | null {
  return attrOf(tag, "name") || attrOf(tag, "id") || slug(attrOf(tag, "aria-label") ?? attrOf(tag, "placeholder") ?? "") || null;
}

/** A form's name: its name or id, else its aria-label, else "form-<n>" for the nth form on the page. The browser uses the same rule. */
export function formName(openTag: string, n: number): string {
  return attrOf(openTag, "name") || attrOf(openTag, "id") || slug(attrOf(openTag, "aria-label") ?? "") || `form-${n}`;
}

/** Forms worth wiring on a page: not search boxes (GET forms, or ones with a search field). */
export function findForms(html: string, page: string): FoundForm[] {
  const out: FoundForm[] = [];
  let n = 0;
  for (const m of html.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form>/gi)) {
    n++;
    const [, open, inner] = m;
    if (/^get$/i.test(attrOf(open, "method") ?? "") || /role\s*=\s*["']?search/i.test(open) || /type\s*=\s*["']?search/i.test(inner)) continue;
    const fields = new Set<string>();
    for (const f of inner.matchAll(/<(input|textarea|select)\b[^>]*>/gi)) {
      const type = (attrOf(f[0], "type") ?? "").toLowerCase();
      if (["submit", "button", "reset", "image", "file"].includes(type)) continue;
      const name = fieldName(f[0]);
      if (name) fields.add(name);
    }
    if (fields.size) out.push({ name: formName(open, n), fields: [...fields], page });
  }
  return out;
}

/** Netlify's deploy-time copy of every form: one hidden form per name, with every field name used. */
export function netlifyFormsPage(forms: FoundForm[]): string {
  const merged = new Map<string, Set<string>>();
  for (const f of forms) merged.set(f.name, new Set([...(merged.get(f.name) ?? []), ...f.fields]));
  const blocks = [...merged].map(
    ([name, fields]) =>
      `<form name="${attr(name)}" data-netlify="true" netlify-honeypot="bot-field" hidden>\n  <input type="hidden" name="form-name" value="${attr(name)}">\n  <input name="bot-field">\n${[...fields].map((f) => `  <input name="${attr(f)}">`).join("\n")}\n</form>`,
  );
  return `<!doctype html>\n<!-- Written by npm run ship --forms netlify so Netlify registers these forms at deploy time. Not a page for visitors. -->\n<html><head><meta name="robots" content="noindex"><title>Forms</title></head><body>\n${blocks.join("\n")}\n</body></html>\n`;
}

/** The browser side: sends each wired form to the provider and shows the result in place. */
export function formsScript(provider: FormsProvider): string {
  const config = JSON.stringify({ provider: provider.kind, id: provider.kind === "formspree" ? provider.id : "", file: `/${FORMS_FILE}` });
  return `// Written by npm run ship --forms. Sends this site's forms to ${provider.kind === "netlify" ? "Netlify Forms" : "Formspree"}.
(() => {
  const C = ${config};
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const fieldName = (el) => el.getAttribute("name") || el.id || slug(el.getAttribute("aria-label") || el.getAttribute("placeholder") || "") || null;
  const formName = (form, n) => form.getAttribute("name") || form.getAttribute("id") || slug(form.getAttribute("aria-label") || "") || "form-" + n;
  const skip = (form) => (form.getAttribute("method") || "").toLowerCase() === "get" || form.getAttribute("role") === "search" || form.querySelector("input[type=search]");
  const status = (form, text, ok) => {
    let el = form.querySelector("[data-ship-status]");
    if (!el) {
      el = document.createElement("p");
      el.setAttribute("data-ship-status", "");
      el.setAttribute("role", "status");
      form.appendChild(el);
    }
    el.textContent = text;
    el.style.color = ok ? "" : "#b91c1c";
  };
  document.addEventListener("submit", async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || skip(form)) return;
    event.preventDefault();
    const n = [...document.querySelectorAll("form")].indexOf(form) + 1;
    const data = new URLSearchParams();
    for (const el of form.elements) {
      if (!el.matches("input,textarea,select") || el.disabled || ["submit", "button", "reset", "image", "file"].includes(el.type)) continue;
      if ((el.type === "checkbox" || el.type === "radio") && !el.checked) continue;
      const name = fieldName(el);
      if (name) data.append(name, el.value);
    }
    const trap = form.querySelector("[data-ship-trap]");
    const name = formName(form, n);
    const button = form.querySelector("[type=submit], button:not([type])");
    if (button) button.disabled = true;
    try {
      let res;
      if (C.provider === "netlify") {
        data.set("form-name", name);
        if (trap) data.set("bot-field", trap.value);
        res = await fetch(C.file, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: data.toString() });
      } else {
        if (trap) data.set("_gotcha", trap.value);
        res = await fetch("https://formspree.io/f/" + C.id, { method: "POST", headers: { accept: "application/json" }, body: data });
      }
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      status(form, "Thanks, your message was sent.", true);
    } catch {
      status(form, "Sorry, the message could not be sent. Please try again, or contact us another way.", false);
    } finally {
      if (button) button.disabled = false;
    }
  }, true);
  // A field only bots fill in. Added after load, so it never disturbs the page's own markup.
  const trap = () => {
    for (const form of document.querySelectorAll("form")) {
      if (skip(form) || form.querySelector("[data-ship-trap]")) continue;
      const input = document.createElement("input");
      input.setAttribute("data-ship-trap", "");
      input.tabIndex = -1;
      input.autocomplete = "off";
      input.setAttribute("aria-hidden", "true");
      input.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;opacity:0";
      form.appendChild(input);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(trap, 500));
  else setTimeout(trap, 500);
})();
`;
}

/** The page's tag for the forms script. */
export const formsTag = (): string => `<!-- ship:forms --><script defer src="/${FORMS_SCRIPT}"></script><!-- /ship:forms -->`;
