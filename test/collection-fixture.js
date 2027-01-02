const assert = require("node:assert/strict");
const delay = require("node:timers/promises").setTimeout;
function fixture(req, res) {
  if (req.url === "/fixture.pdf")
    return res
      .writeHead(200, { "Content-Type": "application/pdf" })
      .end("%PDF-1.4\n%%EOF");
  if (req.url === "/broken.pdf")
    return res
      .writeHead(200, { "Content-Type": "application/pdf" })
      .end("<html>wrong</html>");
  if (req.url === "/fixture.png")
    return res
      .writeHead(200, { "Content-Type": "image/png" })
      .end(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      );
  if (!req.url.startsWith("/orders")) return false;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
    .end(`<!doctype html><title>Test</title>
 <input type=hidden value=never-read><div hidden>never-read</div>
 <img src="/fixture.png" alt="image"><a class="doc" href="/fixture.pdf">PDF</a><a class="doc" href="/broken.pdf">PDF</a>
 <div id="many">${"<button>safe</button>".repeat(320)}</div><section id="rows"></section><button id="more">More</button>
 <p id="long">${"a".repeat(36000)}</p>
 <script>
 const virtual=location.search.includes("virtual");
 let i=0;
 function load(){
   if(virtual)rows.replaceChildren();
   const end=Math.min(i+20,virtual?420:128);
   for(;i<end;i++)rows.insertAdjacentHTML("beforeend",'<article data-order-id="'+i+'"><a href="/detail/'+i+'">Row '+i+'</a></article>');
   if(i===(virtual?420:128))more.hidden=true;
 }
 more.onclick=()=>setTimeout(load,50);
 load();
 </script>`);
  return true;
}
async function testCollection(run, url, tabId) {
  const t = { tabId },
    args = {
      ...t,
      itemSelector: "article",
      buttonSelector: "#more",
      expectedLabel: "More",
      delayMs: 300,
    };
  await run("navigate", { ...t, url: url + "orders" });
  await delay(350);
  await run("wait_for", { ...t, selector: "#more" });
  assert.equal(
    (await run("snapshot", { ...t, selector: "#many" })).length,
    300,
  );
  assert.equal(
    (await run("snapshot", { ...t, selector: "#many", offset: 300 })).length,
    20,
  );
  assert((await run("get_page_info", t)).nodes > 320);
  assert((await run("get_status", {})).connected);
  assert((await run("get_capabilities", {})).tools.includes("load_all"));
  assert((await run("get_permissions", {})).rules);
  assert.equal(
    (await run("read_page", { ...t, selector: "#long", offset: 32000 })).text
      .length,
    4000,
  );
  assert(!(await run("get_html", t)).html.includes("never-read"));
  const fields = {
    name: { selector: "a", type: "text" },
    url: { selector: "a", type: "attribute", attribute: "href" },
  };
  const first = await run("extract_data", {
    ...t,
    containerSelector: "article",
    fields,
    limit: 10,
  });
  assert.equal(first.next, 10);
  assert.equal(first.rows[0].name, "Row 0");
  assert.equal((await run("get_images", t)).rows[0].width, 1);
  assert.equal((await run("get_documents", t)).total, 2);
  assert.equal(first.rows[0].url, url + "detail/0");
  const source = new URL(url).origin;
  const pdf = await run("download_documents", {
    ...t,
    source,
    selector: ".doc",
  });
  assert.equal(pdf.files[0].state, "complete", JSON.stringify(pdf));
  assert.equal(pdf.files[1].error, "DOWNLOAD_FAILED");
  const png = { ...t, source, selector: "img" };
  assert.equal((await run("download_images", png)).files[0].state, "complete");
  assert.equal((await run("download_images", png)).files[0].reused, true);
  assert.equal(
    (await run("export_page", { ...t, format: "txt" })).state,
    "complete",
  );
  for (const count of [128, 420]) {
    if (count === 420) {
      await run("navigate", { ...t, url: url + "orders?virtual" });
      await delay(400);
    }
    const { jobId } = await run("load_all", { ...args, fields });
    let status;
    for (let i = 0; i < 50; i++) {
      await delay(350);
      status = await run("get_job_status", { jobId });
      if (status.state !== "running") break;
    }
    assert.equal(status.found, count, JSON.stringify(status));
    assert.equal(status.reason, "BUTTON_HIDDEN");
    if (count === 128) {
      const child = await run("tabs_create", {
        sourceTabId: tabId,
        url: url + "detail/0",
        background: true,
      });
      await delay(350);
      assert.equal(
        (await run("query_elements", { ...t, selector: "article" })).total,
        128,
      );
      assert.equal(
        (await run("get_page_info", { tabId: child.id })).active,
        false,
      );
      await run("tabs_close", { tabId: child.id });
    }
    const result = await run("get_job_result", { jobId, limit: 500 });
    assert.equal(new Set(result.rows.map((r) => r._id)).size, count);
    assert.equal(
      (await run("get_job_result", { jobId, offset: 99, limit: 1 })).rows[0]
        .name,
      "Row 99",
    );
  }
  const { jobId } = await run("start_job", { ...args, mode: "scroll" });
  assert.equal((await run("pause_job", { jobId })).state, "paused");
  assert.equal((await run("cancel_job", { jobId })).state, "cancelled");
  await run("navigate", { ...t, url });
  await delay(500);
}
module.exports = { fixture, testCollection };
