const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { randomBytes } = require("node:crypto");
const net = require("node:net");

module.exports = async function withClient(test) {
  const temp = net.createServer().listen(0, "127.0.0.1");
  await once(temp, "listening");
  const port = temp.address().port;
  temp.close();
  const key = randomBytes(32).toString("hex");
  const child = spawn(
    process.env.PACKAGED_NODE || process.execPath,
    [process.env.PACKAGED_SERVER || "server.js"],
    {
      windowsHide: true,
      env: { ...process.env, GECKO_MCP_KEY: key, GECKO_MCP_PORT: String(port) },
    },
  );
  try {
    const [ready] = await once(child.stderr, "data", {
      signal: AbortSignal.timeout(6000),
    });
    if (!String(ready).includes("listening")) throw Error(String(ready));
    child.stderr.pipe(process.stderr);
    const lines = createInterface({ input: child.stdout });
    let id = 0;
    async function rpc(method, params = {}) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
      );
      const [line] = await once(lines, "line", {
        signal: AbortSignal.timeout(process.env.LARGE_TRANSFER ? 180000 : 15000),
      });
      return JSON.parse(line).result;
    }
    const call = (name, args) => rpc("tools/call", { name, arguments: args });
    await rpc("initialize", { protocolVersion: "2025-11-25" });
    const cancel = () =>
      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: id },
        }) + "\n",
      );
    await test({ key, port, rpc, call, cancel });
  } finally {
    child.stdin.end();
  }
};
