const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  vm = require("node:vm");
const code = (f) => fs.readFileSync("extension/" + f + ".js", "utf8");
async function setup() {
  const browser = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { onRemoved: { addListener() {} } },
  };
  const ctx = {
    browser,
    URL,
    crypto,
    activeTransfer: null,
    paired: true,
    setTimeout,
    clearTimeout,
    safeUrl: (s) => new URL(s),
  };
  const g = vm.runInNewContext(
    ["tools", "commands", "grants", "bulk"].map(code).join("\n") +
      "\n({ruleFor,ruleMatch,rules,agentTabs,validateCommand,bulkRun,resetBulkJobs,rulesReady,safePart,inject:f=>{collectInTab=f}})",
    ctx,
  );
  await g.rulesReady;
  return g;
}
const msg = {
  tool: "load_all",
  expected: "https://shop.example/orders/",
  args: {
    tabId: 8,
    buttonSelector: "#more",
    expectedLabel: "More",
    itemSelector: ".card",
    delayMs: 300,
  },
};
test("tab, origin, path, selector and purpose scope the grant, not generic clicks", async () => {
  const g = await setup();
  g.rules.push({ spec: g.ruleFor(msg), tab: 8 });
  assert(g.ruleMatch(msg));
  for (const args of [
    { tabId: 2 },
    { expectedLabel: "Pay" },
    { buttonSelector: "#buy" },
    { itemSelector: "body" },
  ])
    assert(!g.ruleMatch({ ...msg, args: { ...msg.args, ...args } }));
  for (const expected of [
    "https://shop.example/pay",
    "https://other.example/orders/",
    "http://shop.example/orders/",
  ])
    assert(!g.ruleMatch({ ...msg, expected }));
  for (const tool of ["click", "fill", "tabs_close", "press_key"])
    assert(!g.ruleFor({ ...msg, tool }));
  g.agentTabs.add(8);
  assert(g.ruleFor({ ...msg, tool: "tabs_close" }));
  assert.throws(() => g.safePart("../escape"));
  assert.throws(() =>
    g.validateCommand({
      ...msg,
      args: { ...msg.args, fields: { price: { type: "eval" } } },
    }),
  );
});
test("revocation stops jobs even if page read finishes after reset", async () => {
  const g = await setup();
  let release,
    steps = 0;
  g.inject(async (m, t, a, step) => {
    if (step) steps++;
    return new Promise((r) => (release = r));
  });
  const { jobId } = await g.bulkRun(msg);
  g.resetBulkJobs();
  release({ rows: [{ _id: "a" }] });
  await new Promise((r) => setImmediate(r));
  assert.equal(steps, 0);
  await assert.rejects(
    g.bulkRun({ tool: "get_job_result", args: { jobId } }),
    /JOB_NOT_FOUND/,
  );
});
test("human verification pauses without clicking, cancel retains partial rows", async () => {
  const g = await setup();
  let calls = 0;
  g.inject(async () =>
    ++calls === 1
      ? { rows: [{ _id: "a" }, { _id: "a" }] }
      : { reason: "USER_VERIFICATION_REQUIRED" },
  );
  const { jobId } = await g.bulkRun(msg);
  await new Promise((r) => setImmediate(r));
  const action = (tool) => g.bulkRun({ tool, args: { jobId } });
  assert.equal((await action("get_job_status")).state, "paused");
  assert.equal((await action("cancel_job")).state, "cancelled");
  assert.equal((await action("get_job_result")).found, 1);
  assert.equal(calls, 2);
});

test("order card parser preserves amounts, dates and cancelled item flag", () => {
  const { parseCard } = require("../scripts/orders");
  const url =
    "https://www.vseinstrumenti.ru/user/orders/active/00000000-0000-0000-0000-000000000001/";
  const card = parseCard(
    "Выдан\nЗаказ от 7 января 2024 №2401-000000-00000\nОплачен\n1 234,50 ₽\nСмотреть отмененные",
    url,
  );
  assert.equal(card.date, "2024-01-07");
  assert.equal(card.rub, 1234.5);
  assert.equal(card.cancelledItems, true);
  assert.throws(() => parseCard("Оплата", url));
});
test("local archive includes only generated files and rejects traversal", () => {
  const archive = require("../scripts/archive-export");
  const path = require("node:path"),
    { unzipSync } = require("fflate");
  fs.mkdirSync("dist", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("dist/archive-test-"));
  try {
    fs.mkdirSync(path.join(dir, "orders"));
    const name = crypto.randomUUID() + ".txt";
    fs.writeFileSync(path.join(dir, "orders", name), "test");
    fs.writeFileSync(path.join(dir, "orders", "unrelated.txt"), "no");
    const saved = archive(dir, "orders", dir);
    const contents = unzipSync(fs.readFileSync(saved));
    assert.deepEqual(Object.keys(contents), [name, "SHA256SUMS.txt"]);
    assert.throws(() => archive(dir, "../../", dir));
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test("visible document labels without href remain hints, hidden labels stay private", () => {
  const href="https://shop.example/orders/";
  const make=(tag,label,hidden=false)=>({
    localName:tag, innerText:label, textContent:label, dataset:{}, childElementCount:0,
    getAttribute:()=>null, checkVisibility:()=>!hidden, closest:()=>null,
    matches:()=>tag==="a",
  });
  const nodes=[make("a","Электронный чек"),make("span","Документы"),
    make("span","Корзина"),make("a","Чек",true),
    {...make("a","Download"),href:"https://shop.example/file.pdf"}];
  const document={title:"",body:{innerText:""},querySelectorAll:s=>s.includes("captcha")?[]:nodes,
    createTreeWalker:n=>{let first=true;return {nextNode(){if(!first)return false;first=false;return true;},currentNode:{parentElement:n,textContent:n.innerText}}}};
  const run=vm.runInNewContext(code("collection")+";collectDOM",{document,location:{href},URL,NodeFilter:{SHOW_TEXT:4}});
  const found=run("get_documents",{},href);
  assert.equal(found.total,3);
  assert.deepEqual(Array.from(found.rows,r=>r.directLink),[false,false,true]);
  document.body.innerText="Пожалуйста, пройдите проверку, чтобы получить доступ к сайту.";
  assert.equal(run("load_all",{},href,true).reason,"USER_VERIFICATION_REQUIRED");
});
