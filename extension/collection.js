// Injected in the isolated world. No eval, page handlers or arbitrary attributes.
function collectDOM(tool, a, expected, step = false) {
  if (location.href !== expected) throw Error("PAGE_CHANGED");
  const denied =
    "input,textarea,select,script,style,noscript,template,object,embed,iframe,[hidden],[inert],[aria-hidden=true],[contenteditable]";
  const visible = (n) =>
    !!n &&
    !n.closest(denied) &&
    n.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  if (
    [
      ...document.querySelectorAll(
        'iframe[src*="captcha"],[id*="captcha" i],.cf-turnstile',
      ),
    ].some(visible) ||
    /captcha|access denied|проверка безопасности|пройдите проверку,? чтобы получить доступ|я не робот|verify (?:that )?you are human|подтвердите, что вы|just a moment|403 forbidden/i.test(
      document.title + " " + document.body.innerText.slice(0, 800),
    )
  )
    return { reason: "USER_VERIFICATION_REQUIRED", rows: [] };
  const link = (s) => {
    try {
      if (!s) return null;
      const u = new URL(s, location.href);
      if (
        !/^https?:$/.test(u.protocol) ||
        u.username ||
        u.password ||
        u.href.length > 4096
      )
        return null;
      u.hash = "";
      if (u.search) {
        const pairs = u.search.slice(1).split("&");
        if (
          pairs.some(
            (pair) =>
              !/^(page|id|sku|size|width|height|w|h|format|v)=[a-z0-9._-]{1,48}$/i.test(
                pair,
              ),
          )
        ) {
          if (a.source) return null;
          u.search = "";
        }
      }
      return u.href;
    } catch {
      return null;
    }
  };
  const clean = (s) =>
    String(s || "").replace(
      /\bBearer\s+\S+|(?:password|token|secret|sessionid|authorization|пароль)\s*[:=]\s*\S+/gi,
      "[redacted]",
    );
  function textOf(n) {
    if (!visible(n)) return "";
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT),
      blocks = [];
    while (w.nextNode())
      if (visible(w.currentNode.parentElement))
        blocks.push(w.currentNode.textContent.trim());
    return clean(blocks.filter(Boolean).join(" "));
  }
  function attr(n, k) {
    if (!visible(n)) return null;
    if (["href", "src", "currentSrc"].includes(k)) return link(n[k]);
    if (k === "srcset")
      return (n.srcset || "")
        .split(",")
        .map((x) => link(x.trim().split(/\s+/)[0]))
        .filter(Boolean);
    if (
      !/^(alt|title|role|aria-label|data-(?:id|sku|product-id|order-id|code|article|item-id))$/.test(
        k,
      )
    )
      throw Error("ATTRIBUTE_NOT_ALLOWED");
    return clean(n.getAttribute(k)).slice(0, 2048);
  }
  const select = (s) => {
    try {
      return [...document.querySelectorAll(s)].filter(visible);
    } catch {
      throw Error("INVALID_SELECTOR");
    }
  };
  if (tool === "get_page_info")
    return {
      ready: document.readyState,
      nodes: document.getElementsByTagName("*").length,
      title: clean(document.title),
      url: link(location.href),
      height: document.documentElement.scrollHeight,
      scrollY: window.scrollY, viewport: window.innerHeight,
    };
  if (tool === "get_html" || tool === "export_page") {
    const root = a.selector ? select(a.selector)[0] : document.body;
    if (!root) throw Error("ELEMENT_NOT_FOUND");
    if (tool === "export_page" && a.format !== "html")
      return { text: textOf(root), url: link(location.href) };
    const copy = (n) => {
      if (n.nodeType === 3)
        return document.createTextNode(clean(n.textContent));
      if (n.nodeType !== 1 || !visible(n)) return null;
      const out = document.createElement(
        /^(div|section|h[1-6]|p|br|span|ul|ol|li|table|tbody|tr|th|td|strong|em|a|img)$/.test(
          n.localName,
        )
          ? n.localName
          : "div",
      );
      for (const k of ["href", "alt", "title", "data-id", "data-sku"]) {
        const v = n.hasAttribute(k) && attr(n, k);
        if (v) out.setAttribute(k, v);
      }
      for (const child of n.childNodes) {
        const c = copy(child);
        if (c) out.append(c);
      }
      return out;
    };
    const html = copy(root).outerHTML,
      offset = a.offset || 0,
      end = offset + (a.limit || 500) * 100;
    return tool === "export_page"
      ? { html }
      : {
          html: html.slice(offset, end),
          length: html.length,
          next: end < html.length ? end : null,
        };
  }
  const list =
    a.itemSelector ||
    a.containerSelector ||
    a.selector ||
    {
      get_images: "img",
      get_links: "a[href]",
      get_documents: "a,button,summary,[role=button],[role=link],[aria-controls],[tabindex],[download],span,div",
    }[tool] ||
    "body *";
  let nodes = select(list);
  if (tool === "get_images") nodes = nodes.filter((n) => n.localName === "img");
  if (tool === "get_links")
    nodes = nodes.filter((n) => n.localName === "a" && link(n.href));
  if (tool === "get_documents") {
    const control = "a,button,summary,[role=button],[role=link],[aria-controls],[tabindex],[download]";
    const doc = /\.pdf\b|документ|гаранти|инструкц|паспорт|сертификат|накладн|(?:^|\s)чек(?=\s|$|[.,:])|сч[её]т|pdf|invoice|receipt|manual|datasheet/i;
    nodes = nodes.filter((n) => {
      // Read labels only. Discovery never clicks or grants download permission.
      const fields = [n.href, n.title, n.getAttribute("aria-label"), n.getAttribute("download")];
      if (!a.selector && !n.matches(control)) {
        if (n.closest(control) || n.childElementCount) return false;
        return /^(документы?|электронный чек|инструкци[ия]|паспорт|documents?|receipt|manual|datasheet)$/i.test(n.textContent.trim());
      }
      return [...fields, n.innerText].some((v) => v && doc.test(v.trim()));
    });
  }
  const offset = a.offset || 0,
    limit = a.limit || 100,
    rows = [];
  let characters = 0;
  for (const n of nodes.slice(offset, offset + limit)) {
    const row = {};
    if (a.fields) {
      for (const [k, f] of Object.entries(a.fields)) {
        const child = f.selector ? n.querySelector(f.selector) : n;
        row[k] = !visible(child)
          ? null
          : f.type === "text"
            ? textOf(child)
            : attr(child, f.attribute);
      }
    } else if (tool === "get_images") {
      Object.assign(row, {
        src: attr(n, "src"),
        currentSrc: attr(n, "currentSrc"),
        srcset: attr(n, "srcset"),
        alt: attr(n, "alt"),
        width: n.naturalWidth,
        height: n.naturalHeight,
        loaded: n.complete && n.naturalWidth > 0,
        original: link(n.closest("a")?.href),
      });
      row.format =
        row.currentSrc
          ?.split("?")[0]
          .match(/\.(jpg|jpeg|png|gif|webp|avif)$/i)?.[1] || null;
    } else
      Object.assign(row, {
        ...(tool === "get_documents" ? { directLink: !!link(n.href), label: attr(n, "aria-label") } : {}),
        tag: n.localName,
        text: textOf(n),
        href: link(n.href),
        title: attr(n, "title"),
        alt: attr(n, "alt"),
      });
    const key =
      (a.keyField && row[a.keyField]) ||
      n.dataset.orderId ||
      n.dataset.productId ||
      n.dataset.id ||
      n.dataset.sku ||
      row.href ||
      row.currentSrc;
    if (key && !Object.hasOwn(row, "_id")) row._id = String(key).slice(0, 4096);
    characters += JSON.stringify(row).length;
    if (characters > 1800000) {
      if (!rows.length) throw Error("RESULT_TRUNCATED");
      break;
    }
    rows.push(row);
  }
  const result = {
    rows,
    total: nodes.length,
    next: offset + rows.length < nodes.length ? offset + rows.length : null,
  };
  if (step) {
    if (a.mode === "scroll") {
      if (!nodes.length) return { ...result, reason: "ELEMENT_NOT_FOUND" };
      nodes.at(-1).scrollIntoView({ block: "start" });
    } else {
      const buttons = select(a.buttonSelector);
      if (!buttons.length) return { ...result, reason: "BUTTON_HIDDEN" };
      const b = buttons[0];
      if (
        buttons.length !== 1 ||
        !b.matches("button,summary,div[role=button],span[role=button]") ||
        b.closest("a,form,label,[contenteditable]") ||
        b.form ||
        !b.getClientRects().length ||
        b.matches(":disabled,[aria-disabled=true]") ||
        b.innerText.trim() !== a.expectedLabel ||
        /delete|checkout|pay\b|purchase|submit|оформ|купить|оплат|корзин|удал|заказать|отправ/i.test(
          b.innerText,
        )
      )
        return { ...result, reason: "BUTTON_MISMATCH" };
      if (
        a.mode === "expand" &&
        (b.getAttribute("aria-expanded") === "true" ||
          b.closest("details")?.open)
      )
        return { ...result, reason: "ALREADY_OPEN" };
      // "Continue" is ambiguous outside a list. Never advance checkout or a modal.
      if (/^(продолжить|continue)$/i.test(a.expectedLabel)) {
        const last = nodes.at(-1);
        const parent = last?.parentElement;
        if (!parent || !last.isConnected || last.contains(b) ||
            !parent.parentElement || parent.parentElement === document.body ||
            !parent.parentElement.contains(b) ||
            !(last.compareDocumentPosition(b) & 4) ||
            b.closest('dialog,[role=dialog],[role=alertdialog],nav,aside,footer,[aria-modal=true]') ||
            b.querySelector("a,input,button") ||
            /checkout|payment|\/cart\b|\/pay\b/i.test(location.pathname))
          return { ...result, reason: "BUTTON_MISMATCH" };
      }
      b.scrollIntoView({block:"center",behavior:"instant"});
      if (!b.isConnected || !visible(b) || b.innerText.trim() !== a.expectedLabel ||
          location.href !== expected) return {...result,reason:"PAGE_CHANGED"};
      b.click();
    }
  }
  return result;
}
