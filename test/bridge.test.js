const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac, randomBytes } = require("node:crypto");
const WebSocket = require("ws");
const withClient = require("./client");

const connect = (port, origin = "moz-extension://abcd-1234") =>
  new WebSocket("ws://127.0.0.1:" + port + "/bridge", { origin });
async function next(ws) {
  const [data] = await once(ws, "message", {
    signal: AbortSignal.timeout(3000),
  });
  return JSON.parse(data);
}
async function pair(port, key, invalid = false) {
  const ws = connect(port);
  const { challenge } = await next(ws);
  const nonce = randomBytes(32).toString("hex");
  const sign = (role) =>
    createHmac("sha256", Buffer.from(key, "hex"))
      .update(role + ":" + challenge + nonce)
      .digest("hex");
  ws.send(JSON.stringify({ nonce, proof: sign("browser") }));
  if (invalid) {
    assert.equal((await once(ws, "close"))[0], 1008);
    return;
  }
  assert.equal((await next(ws)).proof, sign("server"));
  return ws;
}

test("MCP schema rejects code, extra arguments, invalid tabs and unsafe schemes", () =>
  withClient(async ({ rpc, call }) => {
    const { tools } = await rpc("tools/list");
    assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
    for (const [name, args] of [
      ["download_model", {url:"https://example.org/3d-models/"+"a".repeat(32)}],
      ["download_model", {url:"https://sketchfab.com/3d-models/"+"a".repeat(32),filename:"../file"}],
      ["evaluate", {}],
      ["tabs_list", { unexpected: true }],
      ["click", { tabId: -1 }],
      ["navigate", { tabId: 1, url: "file:///test" }],
    ]) {
      assert.match(
        (await call(name, args)).content[0].text,
        /invalid arguments/,
      );
    }
    assert.match((await call("tabs_list", {})).content[0].text, /pair/);
  }));
test("ordinary web origins and incorrect proofs are rejected", () =>
  withClient(async ({ port }) => {
    const ws = connect(port, "https://example.org");
    await assert.rejects(once(ws, "open"), /401|403/);
    await pair(port, "0".repeat(64), true);
  }));
test("exclusive session, reply correlation, cancellation, disconnect", () =>
  withClient(async ({ port, key, call, cancel }) => {
    const ws = await pair(port, key);
    const other = connect(port);
    assert.equal((await once(other, "close"))[0], 1008);
    const result = call("tabs_list", {});
    const cmd = await next(ws);
    ws.send(JSON.stringify({ id: "unrelated", result: "wrong" }));
    ws.send(JSON.stringify({ id: cmd.id, result: [] }));
    assert.equal((await result).content[0].text, "[]");
    const queued = call("tabs_list", {});
    const active = await next(ws);
    cancel();
    assert.equal((await next(ws)).cancel, active.id);
    assert.match((await queued).content[0].text, /cancelled/);
    const pending = call("tabs_list", {});
    await next(ws);
    ws.close();
    assert.match((await pending).content[0].text, /disconnected/);
  }));
