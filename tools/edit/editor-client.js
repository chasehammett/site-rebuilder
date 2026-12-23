// The in-page editor that `npm run edit` adds to every page. Turn editing on,
// click any text to type, click an image to replace it, then Save. Only the
// words you changed are sent: the server finds them in the source and
// changes them there, so nothing the site's scripts did to the page is saved.
(() => {
  const script = document.currentScript;
  const MODE = script?.dataset.mode === "next" ? "next" : "html";
  const INLINE = new Set(["A", "ABBR", "B", "BDI", "BDO", "BR", "CITE", "CODE", "DATA", "DFN", "EM", "I", "KBD", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR"]);
  const NEVER = "script,style,noscript,template,svg,textarea,input,select,option,iframe,canvas,video,audio,math";
  const NOTE_KEY = "site-rebuilder-edit-note";

  /** @type {Map<Element, {texts: string[]}>} */
  const originals = new Map();
  /** @type {Map<HTMLImageElement, {src: string, srcset: string | null, sources: {el: Element, srcset: string | null}[], url: string}>} */
  const images = new Map();
  let editing = false;
  let blocks = [];

  const textNodes = (el) => {
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) out.push(walk.currentNode);
    return out;
  };

  /** An element whose direct text is visible and whose children are only inline formatting. */
  const isTextBlock = (el) => {
    if (el.closest(NEVER) || el.closest("[data-se-toolbar]")) return false;
    if (MODE === "html" && !el.hasAttribute("data-se")) return false;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return false;
    return [...el.querySelectorAll("*")].every((c) => INLINE.has(c.tagName) && (MODE === "next" || c.hasAttribute("data-se") || c.tagName === "BR"));
  };

  /** Text blocks with no text block around them (a <p> is edited whole, not its <a> separately). */
  const findBlocks = () => {
    const all = new Set([...document.body.querySelectorAll("*")].filter(isTextBlock));
    return [...all].filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (all.has(p)) return false;
      return true;
    });
  };

  // ---------- toolbar (shadow DOM so the site's CSS cannot reach it) ----------
  const host = document.createElement("div");
  host.setAttribute("data-se-toolbar", "");
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .bar{font:13px/1.3 system-ui,sans-serif;background:#111;color:#fff;border-radius:10px;padding:8px;display:flex;gap:6px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.35)}
      button{font:inherit;border:0;border-radius:6px;padding:6px 10px;cursor:pointer;background:#333;color:#fff}
      button.on{background:#2563eb} button.save{background:#16a34a} button:disabled{opacity:.4;cursor:default}
      .count{padding:0 4px;min-width:5.5em} .note{font:12px/1.4 system-ui,sans-serif;background:#fff;color:#111;border-radius:8px;padding:8px 10px;margin-bottom:6px;max-width:360px;max-height:40vh;overflow:auto;box-shadow:0 6px 24px rgba(0,0,0,.25);white-space:pre-wrap}
      .note:empty{display:none}
    </style>
    <div class="note"></div>
    <div class="bar"><button class="toggle">Edit</button><span class="count">0 changes</span><button class="save" disabled>Save</button><button class="discard" disabled>Discard</button></div>`;
  const $ = (s) => shadow.querySelector(s);
  const note = (text) => ($(".note").textContent = text);

  const changeCount = () => {
    let n = 0;
    for (const [el, orig] of originals) if (textNodes(el).map((t) => t.textContent).join("\u0001") !== orig.texts.join("\u0001")) n++;
    return n + images.size;
  };
  const refresh = () => {
    const n = changeCount();
    $(".count").textContent = `${n} change${n === 1 ? "" : "s"}`;
    $(".save").disabled = $(".discard").disabled = n === 0;
  };

  // ---------- editing ----------
  const remember = (el) => {
    if (!originals.has(el)) originals.set(el, { texts: textNodes(el).map((t) => t.textContent) });
  };

  const setEditing = (on) => {
    editing = on;
    $(".toggle").classList.toggle("on", on);
    $(".toggle").textContent = on ? "Editing" : "Edit";
    if (on) {
      blocks = findBlocks();
      for (const el of blocks) {
        el.setAttribute("contenteditable", "true");
        el.setAttribute("spellcheck", "true");
        el.style.outline = "1px dashed rgba(37,99,235,.55)";
        el.style.outlineOffset = "2px";
      }
      for (const img of document.querySelectorAll("img")) if (MODE === "next" || img.hasAttribute("data-se")) img.style.cursor = "copy";
      note("Click text to type. Click an image to replace it. Links and buttons do nothing while editing.");
      setTimeout(() => $(".note").textContent.startsWith("Click text") && note(""), 4000);
    } else {
      for (const el of blocks) {
        el.removeAttribute("contenteditable");
        el.removeAttribute("spellcheck");
        el.style.outline = el.style.outlineOffset = "";
      }
      for (const img of document.querySelectorAll("img")) img.style.cursor = "";
    }
  };

  const blockOf = (node) => blocks.find((b) => b.contains(node));

  // While editing, clicks edit instead of navigating or opening menus.
  document.addEventListener(
    "click",
    (event) => {
      if (!editing || event.composedPath().includes(host)) return;
      const target = /** @type {Element} */ (event.target);
      const img = target.closest?.("img");
      if (blockOf(target)) {
        if (target.closest("a,button,label,summary")) event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (img && (MODE === "next" || img.hasAttribute("data-se"))) pickImage(img);
    },
    true,
  );
  for (const type of ["pointerdown", "mousedown", "submit"]) {
    document.addEventListener(type, (event) => {
      if (editing && !event.composedPath().includes(host) && !blockOf(event.target)) event.stopPropagation();
    }, true);
  }
  document.addEventListener("focusin", (event) => {
    const block = blockOf(event.target);
    if (editing && block) remember(block);
  });
  document.addEventListener("beforeinput", (event) => {
    const block = editing && blockOf(event.target);
    if (!block) return;
    remember(block);
    // One line of text per element: Enter finishes, and formatting shortcuts do nothing.
    if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak" || event.inputType.startsWith("format")) event.preventDefault();
  });
  document.addEventListener("keydown", (event) => {
    if (editing && event.key === "Enter" && blockOf(event.target)) {
      event.preventDefault();
      /** @type {HTMLElement} */ (event.target).blur();
    }
  });
  document.addEventListener("paste", (event) => {
    if (!editing || !blockOf(event.target)) return;
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData?.getData("text/plain").replace(/\s+/g, " ") ?? "");
  });
  document.addEventListener("input", (event) => {
    if (editing && blockOf(event.target)) refresh();
  });

  // ---------- images ----------
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/jpeg,image/png,image/webp,image/avif,image/gif,image/svg+xml";
  let pickingFor = null;

  /** The image's path in the source: Next's optimizer URLs carry it in ?url=. */
  const sourceSrc = (img) => {
    const raw = img.getAttribute("src") ?? "";
    const u = new URL(raw, location.href);
    return u.pathname === "/_next/image" && u.searchParams.get("url") ? u.searchParams.get("url") : raw;
  };

  const pickImage = (img) => {
    pickingFor = img;
    picker.value = "";
    picker.click();
  };

  picker.addEventListener("change", async () => {
    const file = picker.files?.[0];
    const img = pickingFor;
    if (!file || !img) return;
    note(`Uploading ${file.name}...`);
    const res = await fetch(`/__edit/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": file.type }, body: file });
    const body = await res.json().catch(() => ({ error: `upload failed (${res.status})` }));
    if (!res.ok) return note(body.error);
    const picture = img.parentElement?.tagName === "PICTURE" ? img.parentElement : null;
    if (!images.has(img)) {
      images.set(img, {
        src: sourceSrc(img),
        srcset: img.getAttribute("srcset"),
        sources: picture ? [...picture.querySelectorAll("source")].map((el) => ({ el, srcset: el.getAttribute("srcset") })) : [],
        url: body.url,
      });
    }
    images.get(img).url = body.url;
    img.removeAttribute("srcset");
    for (const s of picture?.querySelectorAll("source") ?? []) s.setAttribute("srcset", body.url);
    img.src = body.url;
    note("");
    refresh();
  });

  // ---------- save and discard ----------
  /** Changed text runs in one element, or a reason they cannot be saved. */
  const changesIn = (el, orig) => {
    const now = textNodes(el).map((t) => t.textContent);
    if (now.length === orig.texts.length) {
      return { changes: orig.texts.map((old, i) => ({ old, new: now[i] })).filter((c) => c.old !== c.new) };
    }
    // Typing can merge or remove text runs; that is fine when the element is plain text.
    if (el.children.length === 0 && orig.texts.length <= 1) return { changes: [{ old: orig.texts.join(""), new: el.textContent }] };
    return { error: `"${orig.texts.join("").trim().slice(0, 40)}": the change crossed bold, italic or link text. Discard and keep each change inside one run of text.` };
  };

  const save = async () => {
    const failed = [];
    const html = [];
    const texts = [];
    const imageEdits = [];
    for (const [el, orig] of originals) {
      const result = changesIn(el, orig);
      if (result.error) failed.push(result.error);
      else if (result.changes.length) {
        if (MODE === "html") {
          const [file, start] = el.getAttribute("data-se").split("|");
          html.push({ file, start: Number(start), tag: el.tagName.toLowerCase(), kind: "text", changes: result.changes });
        } else texts.push(...result.changes.filter((c) => c.old.trim()));
      }
    }
    for (const [img, orig] of images) {
      if (MODE === "html") {
        const at = (el) => el.getAttribute("data-se")?.split("|");
        const [file, start] = at(img);
        html.push({ file, start: Number(start), tag: "img", kind: "attr", attr: "src", value: orig.url });
        if (orig.srcset !== null) html.push({ file, start: Number(start), tag: "img", kind: "attr", attr: "srcset", value: null });
        for (const s of orig.sources) {
          const loc = at(s.el);
          if (loc) html.push({ file: loc[0], start: Number(loc[1]), tag: "source", kind: "attr", attr: "srcset", value: orig.url });
        }
      } else imageEdits.push({ old: orig.src, new: orig.url });
    }
    const body = MODE === "html" ? { edits: html } : { texts, images: imageEdits };
    note("Saving...");
    const res = await fetch("/__edit/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const report = await res.json().catch(() => ({ error: `save failed (${res.status})` }));
    if (!res.ok) return note(report.error);
    const lines = [`Saved ${report.applied} change${report.applied === 1 ? "" : "s"}${report.files.length ? ` to ${report.files.join(", ")}` : ""}.`];
    for (const f of [...failed, ...report.failed]) lines.push(`Not saved: ${f}`);
    try {
      sessionStorage.setItem(NOTE_KEY, lines.join("\n"));
    } catch {
      /* storage blocked: the note is lost on reload, the save is not */
    }
    // Saved files change offsets, so the page reloads to pick up fresh positions.
    location.reload();
  };

  const discard = () => {
    for (const [el, orig] of originals) {
      const nodes = textNodes(el);
      if (nodes.length === orig.texts.length) orig.texts.forEach((t, i) => (nodes[i].textContent = t));
      else location.reload();
    }
    for (const [img, orig] of images) {
      img.src = orig.src;
      if (orig.srcset !== null) img.setAttribute("srcset", orig.srcset);
      for (const s of orig.sources) {
        if (s.srcset === null) s.el.removeAttribute("srcset");
        else s.el.setAttribute("srcset", s.srcset);
      }
    }
    originals.clear();
    images.clear();
    refresh();
  };

  $(".toggle").addEventListener("click", () => setEditing(!editing));
  $(".save").addEventListener("click", save);
  $(".discard").addEventListener("click", discard);
  window.addEventListener("beforeunload", (event) => {
    if (changeCount() > 0 && !$(".note").textContent.startsWith("Saving")) event.preventDefault();
  });

  const start = () => {
    document.body.appendChild(host);
    try {
      const saved = sessionStorage.getItem(NOTE_KEY);
      if (saved) {
        note(saved);
        // Kept a few seconds, so the note survives the extra reload Next's hot reload can do after a save.
        setTimeout(() => {
          sessionStorage.removeItem(NOTE_KEY);
          if (!saved.includes("Not saved") && $(".note").textContent === saved) note("");
        }, 5000);
      }
    } catch {
      /* storage blocked */
    }
    window.__siteEditor = { setEditing, save, discard, count: changeCount };
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
