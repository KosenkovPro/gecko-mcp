// Read-only export via the existing authenticated Firefox relay. No server startup.
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const sleep = require("node:timers/promises").setTimeout;
const months =
  "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(
    " ",
  );
const base =
  "https://www.vseinstrumenti.ru/user/orders/all/?contractorId=physical";
const dir = path.resolve(__dirname, "../dist/private-orders");
function parseCard(text, url) {
  const clean = text.replace(/\s+/g, " ").trim();
  const m = clean.match(
    /^([а-яё -]+?) Заказ от (\d+) ([а-яё]+) (\d{4}) №\s*([\d-]+) (?:([а-яё -]+?) )?([\d ]+(?:,\d+)?) ₽/i,
  );
  if (
    !m ||
    !/^https:\/\/www\.vseinstrumenti\.ru\/user\/orders\/[a-z-]+\/[a-z0-9-]+\/?$/i.test(
      url,
    )
  )
    throw Error("Unexpected card format or missing detail link");
  const [, status, d, month, y, number, payment = null, price] = m,
    monthId = months.indexOf(month) + 1;
  assert(monthId && /^\d+(?:-\d+)+$/.test(number));
  return {
    number,
    date: [y, String(monthId).padStart(2, "0"), d.padStart(2, "0")].join("-"),
    status,
    payment,
    rub: Number(price.replaceAll(" ", "").replace(",", ".")),
    cancelledItems: /Смотреть отмен[её]нные/.test(clean),
    url,
  };
}
function write(rows, total) {
  assert(
    rows.length &&
      rows.length <= total &&
      new Set(rows.map((r) => r.number)).size === rows.length &&
      new Set(rows.map((r) => r.url)).size === rows.length,
  );
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, "orders.json");
  if (
    fs.existsSync(out) &&
    JSON.parse(fs.readFileSync(out)).length > rows.length
  )
    throw Error("Kept larger previous export");
  const csv = [
    "Номер;Дата;Статус;Оплата;Сумма, ₽;Есть отменённые позиции;Ссылка",
    ...rows.map((r) =>
      Object.values(r)
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(";"),
    ),
  ];
  for (const [name, value] of [
    ["orders.json", JSON.stringify(rows, null, 2)],
    ["orders.csv", "\ufeff" + csv.join("\r\n")],
    [
      "coverage.json",
      JSON.stringify({
        captured: rows.length,
        total,
        complete: rows.length === total,
        at: new Date().toISOString(),
      }),
    ],
  ]) {
    const f = path.join(dir, name),
      temp = f + ".new";
    fs.writeFileSync(temp, value, { mode: 0o600 });
    fs.renameSync(temp, f);
  }
  console.log(rows.length + "/" + total, dir);
}
const moreLabel = /^(?:Продолжить|Показать ещ[её]|Загрузить ещ[её]|Показать больше|Load more|Show more)$/i;
async function controlsFor(call,tabId,selector) {
  const found=[];
  for(let offset=0;offset<30000;offset+=300) {
    const page=await call("snapshot",{tabId,selector,offset,limit:300});
    for(const n of page)
      if(n.role==="button" && !n.disabled && moreLabel.test(n.label))found.push(n);
    if(page.length<300) {
      if(found.length>1)throw Error("Ambiguous pagination buttons");
      return found;
    }
  }
  throw Error("Snapshot limit reached");
}
async function collect() {
  process.env.GECKO_MCP_PROFILE = "Firefox";
  const relay = require("../model-relay").client(
    require("../bridge").getKey(false),
    8978,
    true,
  );
  let seq = 0;
  const call = (name, args = {}) => relay.call(++seq, name, args);
  try {
    const tabs = (await call("tabs_list")).filter((t) => t.url === base);
    const tab = tabs.find((t) => t.active) || (tabs.length === 1 && tabs[0]);
    if (!tab) throw Error("Select the physical orders tab");
    const tabId = tab.id;
    const read = async (selector, offset = 0) => {
      const page = await call("read_page", {
        tabId,
        offset,
        ...(selector ? { selector } : {}),
      });
      if (
        page.url !== base ||
        /captcha|подтвердите, что вы|access denied/i.test(page.text)
      )
        throw Error("Check page manually");
      return page;
    };
    const info = await read(),
      total = Number(
        info.text.match(/Мои заказы\s+(\d+)\s+История покупок/)?.[1],
      );
    assert(total > 0 && total <= 5000);
    const snapshot = (selector) =>
      call("snapshot", { tabId, ...(selector ? { selector } : {}) });
    let anchor;
    for(let offset=0;offset<30000&&!anchor;offset+=300){
      const nodes=await call("snapshot",{tabId,offset,limit:300});
      anchor=nodes.find(n=>n.label==="Подробнее о заказе");
      if(nodes.length<300)break;
    }
    if (!anchor) throw Error("No order links in first snapshot");
    let root;
    const segments = anchor.selector.split(" > ");
    while (segments.length > 1) {
      segments.pop();
      const s = segments.join(" > ");
      if (
        ((await read(s)).text.match(/Заказ\s+от/g) || []).length >=
        Math.min(2, total)
      ) {
        root = s;
        break;
      }
    }
    if (!root) throw Error("Orders container missing");
    if (process.argv.includes("--load-all")) {
      const names = await call(null);
      if (!names.includes("load_all"))
        throw Error(
          "Update server and extension to 0.4.0, or expand the list manually and run without --load-all",
        );
      const outer = root.split(" > ").slice(0, -1).join(" > ");
      if (!outer) throw Error("Cannot scope pagination");
      let controls=await controlsFor(call,tabId,outer);
      for(let pass=0;pass<2;pass++) {
        const button=controls[0];
        if(!button && pass)break;
        const result = await call("load_all", {
          tabId,
          itemSelector: root + " > div",
          ...(button ? {buttonSelector:button.selector,expectedLabel:button.label} : {mode:"scroll"}),
          delayMs: 2000,
          maxIterations: Math.min(total,200),
          keyField: "url",
          fields: {
            text: { type: "text" },
            url: {
              type: "attribute",
              selector: 'a[href*="/user/orders/"]',
              attribute: "href",
            },
          },
        });
        const jobId = result.jobId;
        let view;
        do {
          await sleep(1200);
          view = await call("get_job_status", { jobId });
          console.log(view.state, view.found, view.reason || "");
        } while (view.state === "running");
        if (view.state === "paused")
          throw Error("User verification required. No actions retried.");
        if (view.state!=="done")throw Error(view.reason||"List failed");
        if (view.found === total) {
          const cards = [];
          for (let offset = 0; offset < total;) {
            const part = await call("get_job_result", {
              jobId,
              offset,
              limit: 100,
            });
            cards.push(...part.rows);
            if (part.next == null) break;
            offset = part.next;
          }
          if (cards.length === total && cards.every((x) => x.url)) {
            write(
              cards.map((x) => parseCard(x.text, x.url)),
              total,
            );
            return;
          }
        }
        if(button)break;
        controls=await controlsFor(call,tabId,outer);
      }
    }
    const rows = [];
    for (let i = 1; i <= total; i++) {
      const selector = root + " > div:nth-child(" + i + ")";
      let page;
      try {
        page = await read(selector);
      } catch (e) {
        if (/Element not found/i.test(e.message)) break;
        throw e;
      }
      const links = (await snapshot(selector)).filter(
        (t) => t.label === "Подробнее о заказе",
      );
      if (links.length !== 1) throw Error("Ambiguous detail link at " + i);
      rows.push(parseCard(page.text, links[0].href));
      if (
        i % 20 === 0 &&
        (!fs.existsSync(path.join(dir, "orders.json")) ||
          JSON.parse(fs.readFileSync(path.join(dir, "orders.json"))).length <=
            i)
      )
        write(rows, total);
      await sleep(60);
    }
    write(rows, total);
  } finally {
    relay.close();
  }
}
if (require.main === module)
  collect().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
module.exports = { parseCard,controlsFor };
