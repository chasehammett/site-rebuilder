// Can a visitor act? A rebuilt site that looks right but hides the phone
// number or the "Book now" button still loses customers. These checks look
// for the basics of turning a visit into a call, booking or message.

import { issue, type Issue, type PageFacts } from "../types.ts";

const ACTION = /\b(call|phone|book|schedule|reserve|order|buy|shop|quote|estimate|contact|directions|visit|sign ?up|join|get started|start|try|subscribe|donate|apply|request|enquire|inquire|hire|talk to|chat|email|message|menu|download|register|rsvp)\b/i;
const CONTACT = /contact|book|quote|estimate|appointment|reserv|enquir|inquir|get in touch|schedule|request/i;
// Phone numbers as written for people: separators required, so years, prices and order numbers do not match.
const PHONE = /(?:\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}(?:[\s.-]\d{2,4}){2,4}\b/;
const STREET = /\b\d{1,5}\s+(?:[A-Z][\w'.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Highway|Hwy|Lane|Ln|Drive|Dr|Way|Place|Pl|Court|Ct|Parkway|Pkwy|Square|Sq|Terrace|Circle|Loop)\b\.?/;

const isHome = (url: string): boolean => /^\/(index\.html?)?$/.test(new URL(url).pathname);

/** Phone numbers shown in the text. */
export function phonesIn(text: string): string[] {
  return [...text.matchAll(new RegExp(PHONE, "g"))].map((m) => m[0].trim());
}

/** A street address shown in the text, or null. */
export function streetIn(text: string): string | null {
  return STREET.exec(text)?.[0] ?? null;
}

/** Checks that need the layout of one viewport: what is on the first screen. Home page only. */
export function firstScreenChecks(f: PageFacts): Issue[] {
  if (!isHome(f.url)) return [];
  const acts = f.firstScreen.filter((c) => (c.buttonLike && c.name) || ACTION.test(c.name) || /^(tel|mailto):/i.test(c.href));
  if (acts.length) return [];
  return [issue({ id: "conversion/no-first-screen-action", category: "Conversion", severity: "medium", fixWhere: "rebuild",
    title: `Nothing to act on in the first screen (${f.viewport})`,
    detail: "Visitors decide in seconds. Without a visible call, booking or contact button before scrolling, many leave.",
    fix: "Put one clear button in the hero (Call, Book, Get a quote, Visit), styled as a button, not a text link." },
  [`${new URL(f.url).pathname} at ${f.viewport}: ${f.firstScreen.length ? `only ${f.firstScreen.slice(0, 4).map((c) => `"${c.name || c.href}"`).join(", ")}` : "no links or buttons"}`])];
}

export function conversionChecks(f: PageFacts): Issue[] {
  const out: Issue[] = [];
  const page = new URL(f.url).pathname;
  const tel = f.links.some((l) => /^tel:/i.test(l.rawHref));
  const mail = f.links.some((l) => /^mailto:/i.test(l.rawHref));
  const phones = phonesIn(f.bodyText);

  if (phones.length && !tel) {
    out.push(issue({ id: "conversion/phone-not-tappable", category: "Conversion", severity: "medium", fixWhere: "rebuild",
      title: "Phone number is not a tap-to-call link", detail: "On a phone, a number that is plain text has to be copied by hand. Many people just leave.",
      fix: `Wrap it in <a href="tel:+1...">, using the full international number.` }, phones.slice(0, 3).map((p) => `${page}: ${p}`)));
  }

  const form = f.forms.some((x) => x.method.toLowerCase() !== "get");
  const contactLink = f.links.some((l) => CONTACT.test(l.name) || CONTACT.test(l.rawHref));
  if (!tel && !mail && !form && !contactLink) {
    out.push(issue({ id: "conversion/no-contact-path", category: "Conversion", severity: "medium", fixWhere: "owner",
      title: "No way to get in touch from this page", detail: "There is no phone link, email link, form or link to a contact or booking page.",
      fix: "Ask the owner which contact method they want, then add it to the header or footer of every page." }, [page]));
  }

  if (isHome(f.url)) {
    const street = streetIn(f.bodyText);
    const shown = [street && `address "${street}"`, phones[0] && `phone ${phones[0]}`].filter(Boolean) as string[];
    const missing = [street && !f.structuredData.hasAddress && "address", phones[0] && !f.structuredData.hasPhone && "telephone"].filter(Boolean);
    if (missing.length) {
      out.push(issue({ id: "conversion/local-details-unmarked", category: "Conversion", severity: "low", fixWhere: "rebuild",
        title: `Business ${missing.join(" and ")} not in structured data`,
        detail: "Search engines show hours, address and a call button in local results when the page describes the business in JSON-LD.",
        fix: "Add a LocalBusiness (or a more specific type, such as HardwareStore) JSON-LD block with name, address, telephone and opening hours." },
      [`${page}: shows ${shown.join(" and ")}${f.structuredData.types.length ? `; JSON-LD has ${f.structuredData.types.join(", ")}` : "; no JSON-LD"}`]));
    }
  }
  return out;
}
