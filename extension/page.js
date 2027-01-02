// Runs in the isolated world. Keep this function self-contained.
async function pageAction(name, args, expectedUrl, upload) {
  try {
    if (location.href !== expectedUrl) throw Error("Page changed");
    const { selector, value, key } = args;
    const find = () =>
      selector ? document.querySelector(selector) : document.body;
    if (name === "wait_for") {
      const until = Date.now() + 10000;
      do {
        if (find()?.checkVisibility({ visibilityProperty: true }))
          return { visible: true };
        await new Promise((resolve) => setTimeout(resolve, 100));
      } while (Date.now() < until);
      throw Error("Element did not become visible");
    }
    const el = find();
    if (!el) throw Error("Element not found");
    function describe(node) {
      const tag = node.localName;
      const label =
        node
          .getAttribute("aria-labelledby")
          ?.split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText)
          .join(" ") ||
        node.getAttribute("aria-label") ||
        node.labels?.[0]?.innerText ||
        node.alt ||
        node.placeholder ||
        node.innerText ||
        node.title ||
        "";
      const roles = {
        a: "link",
        button: "button",
        select: "combobox",
        textarea: "textbox",
        img: "img",
        main: "main",
        nav: "navigation",
        summary: "button",
      };
      let role = node.getAttribute("role") || roles[tag] || tag;
      if (/^h[1-6]$/.test(tag)) role = "heading";
      if (tag === "input")
        role =
          {
            submit: "button",
            reset: "button",
            button: "button",
            checkbox: "checkbox",
            radio: "radio",
            range: "slider",
          }[node.type] || "textbox";
      const path = [];
      for (let n = node; n && path.length < 16; n = n.parentElement) {
        if (n.id) {
          path.unshift("#" + CSS.escape(n.id));
          break;
        }
        path.unshift(
          n.localName +
            ":nth-child(" +
            (Array.prototype.indexOf.call(n.parentNode.children, n) + 1) +
            ")",
        );
      }
      return {
        role,
        href:tag==="a" && typeof node.href==="string" && /^https?:/.test(node.href) &&
          node.href.length<=4096 && new URL(node.href).origin===location.origin && !node.hasAttribute("download")
          ?node.href.slice(0,4096):undefined,
        label: label.trim().slice(0, 200),
        selector: path.join(" > ").slice(0, 1024),
        disabled: node.matches(":disabled"),
        checked: node.checked,
        expanded: node.getAttribute("aria-expanded"),
      };
    }
    switch (name) {
      case "read_page": {
        const text = el.innerText || "";
        const offset = args.offset || 0;
        return {
          title: document.title,
          url: location.href,
          text: text.slice(offset, offset + 32000),
          length: text.length,
        };
      }
      case "snapshot": {
        const nodes = []; let skip=args.offset||0;
        const query =
          "a[href],button,input,textarea,select,summary,[role],[tabindex],[contenteditable],h1,h2,h3,h4,h5,h6,nav,main,img[alt],dialog";
        for (const node of [el, ...el.querySelectorAll(query)]) {
          if (
            node.matches(query) &&
            node.checkVisibility({ visibilityProperty: true }) &&
            !node.closest('[aria-hidden="true"],[inert]')
          )
            {if(skip)skip--;else nodes.push(describe(node));}
          if (nodes.length >= (args.limit||300)) break;
        }
        return nodes;
      }
      case "dialog": {
        const dialog = selector
          ? el
          : document.querySelector(
              'dialog[open],[role="dialog"],[role="alertdialog"]',
            );
        if (
          !dialog?.matches(
            'dialog[open],[role="dialog"],[role="alertdialog"]',
          ) ||
          !dialog.checkVisibility()
        )
          throw Error("No visible dialog");
        if (args.action === "inspect")
          return { text: dialog.innerText.slice(0, 8000), ...describe(dialog) };
        if (!dialog.matches("dialog[open]"))
          throw Error("Use click on the dialog's close button");
        if (dialog.requestClose) dialog.requestClose();
        else dialog.close();
        return { closed: !dialog.open };
      }
      case "scroll":
        (selector ? el : window).scrollBy({
          top: args.y,
          left: args.x || 0,
          behavior: "instant",
        });
        break;
      case "click":
        el.scrollIntoView({ block: "center" });
        if (el.matches(":disabled")) throw Error("Disabled control");
        const link = el.closest("a[href],area[href]");
        if (link && !/^https?:/.test(link.href))
          throw Error("Unsupported link scheme");
        el.click();
        break;
      case "fill":
        if (
          el.matches(":disabled") ||
          el.readOnly ||
          el.matches("input[type=password],input[type=file]")
        )
          throw Error("Protected field");
        el.focus();
        if (el.isContentEditable) el.textContent = value;
        else if (el.matches("input,textarea")) el.value = value;
        else throw Error("Expected an editable field");
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: value,
          }),
        );
        el.dispatchEvent(new Event("change", { bubbles: true }));
        break;
      case "select_option":
        if (
          !el.matches("select:enabled") ||
          !Array.from(el.options).some(
            (o) => o.value === value && !o.matches(":disabled"),
          )
        )
          throw Error("Option unavailable");
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        break;
      case "press_key": {
        el.focus();
        const fire = (type) =>
          el.dispatchEvent(
            new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
          );
        if (fire("keydown")) {
          if (key === "Enter" && el.matches("input") && el.form)
            el.form.requestSubmit();
          else if (key === "Enter" && el.matches("button,a")) {
            if (el.matches("a") && !/^https?:/.test(el.href))
              throw Error("Unsupported link scheme");
            el.click();
          } else if (
            (key === "ArrowLeft" || key === "ArrowRight") &&
            el.selectionStart != null
          ) {
            const pos = Math.max(
              0,
              el.selectionStart + (key === "ArrowLeft" ? -1 : 1),
            );
            el.setSelectionRange(pos, pos);
          } else if (key === "ArrowUp" || key === "ArrowDown") {
            const direction = key === "ArrowUp" ? -1 : 1;
            if (el.matches("select:enabled")) {
              const option = el.options[el.selectedIndex + direction];
              if (option && !option.disabled) {
                el.selectedIndex += direction;
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
              }
            } else window.scrollBy(0, direction * 40);
          } else if (key === " " && el.matches("button,input[type=checkbox]"))
            el.click();
          else if (key === "Escape") el.closest("dialog[open]")?.close();
          else if (key === "Tab") {
            const list = Array.from(
              document.querySelectorAll(
                "a[href],button,input,textarea,select,[tabindex]",
              ),
            ).filter(
              (n) =>
                n.tabIndex >= 0 &&
                !n.matches(":disabled") &&
                n.checkVisibility(),
            );
            list[list.indexOf(el) + 1]?.focus();
          } else if (
            key === "Backspace" &&
            !el.readOnly &&
            el.selectionStart != null &&
            el.type !== "password"
          ) {
            const start = el.selectionStart,
              end = el.selectionEnd;
            el.setRangeText(
              "",
              start === end ? Math.max(0, start - 1) : start,
              end,
              "end",
            );
            el.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
        fire("keyup");
        break;
      }
      case "upload_file": {
        if (!el.matches("input[type=file]:enabled"))
          throw Error("Expected file input");
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            [Uint8Array.from(atob(upload.data), (c) => c.charCodeAt(0))],
            upload.name,
            { type: upload.type },
          ),
        );
        el.files = transfer.files;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        break;
      }
      default:
        throw Error("Unsupported action");
    }
    return { ok: true };
  } catch (error) {
    return { failure: String(error) };
  }
}
