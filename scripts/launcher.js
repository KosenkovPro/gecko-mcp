// Run from the extracted portable distribution.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const readline = require("node:readline/promises");
const { Writable } = require("node:stream");
const win = process.platform === "win32";
process.chdir(__dirname);
const tunnel = path.join(
  __dirname,
  "tunnel",
  win ? "tunnel-client.exe" : "tunnel-client",
);
function execute(args, env) {
  const result = spawnSync(tunnel, args, {
    stdio: "inherit",
    env,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error("Tunnel client stopped. Check permissions and network.");
}
function initProfile(dir, id) {
  if (!/^tunnel_[a-zA-Z0-9_-]{1,120}$/.test(id))
    throw Error("Invalid tunnel ID");
  const command = (win ? "./node.exe" : "./node") + " server.js";
  execute(
    [
      "init",
      "--profile-dir",
      dir,
      "--profile",
      "gecko",
      "--sample",
      "sample_mcp_stdio_local",
      "--tunnel-id",
      id,
      "--health-listen-addr",
      "127.0.0.1:0",
      "--mcp-command",
      command,
    ],
    process.env,
  );
}
async function main() {
  if (process.argv.includes("--check")) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecko-check-"));
    try {
      initProfile(dir, "tunnel_0123456789abcdef0123456789abcdef");
      if (
        !fs
          .readFileSync(path.join(dir, "gecko.yaml"), "utf8")
          .includes("server.js")
      )
        throw Error("Profile failed");
      console.log("Local profile check passed. No connection made.");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return;
  }
  if (!process.stdin.isTTY) throw Error("Open in an interactive terminal");
  let hide = false;
  const out = new Writable({
    write(data, enc, done) {
      if (!hide) process.stdout.write(data);
      done();
    },
  });
  const rl = readline.createInterface({
    input: process.stdin,
    output: out,
    terminal: true,
    historySize: 0,
  });
  try {
    console.log("Gecko MCP 0.3   |   Firefox + LibreWolf\n");
    console.log(
      "1  ChatGPT manual mode (all plans)\n2  Local MCP (Codex / Claude Code)\n3  ChatGPT Secure MCP Tunnel (requires OpenAI access)",
    );
    const mode = (await rl.question("Choose 1, 2 or 3: ")).trim();
    if (!["1", "2", "3"].includes(mode)) throw Error("Unknown choice");
    console.log("Install the signed gecko-mcp.xpi from GitHub Releases and press Alt+M.");
    if (mode === "1") {
      console.log(
        "Open an existing chat. Click Link current ChatGPT conversation, then Insert instructions. Send the draft and click a suggested link to review.",
      );
      await rl.question("Press Enter to exit. ");
      return;
    }
    console.log("The server registers the helper automatically. Allow Native Messaging on first use.");
    const firefox = (await rl.question("Choose Firefox (F) or LibreWolf (L) [L] ")).trim().toUpperCase();
    if (!["","F","L"].includes(firefox)) throw Error("Unknown browser");
    const env = { GECKO_MCP_PORT: firefox==="F" ? "8978" : "8977" };
    console.log("In Gecko MCP choose " + (firefox==="F" ? "Firefox" : "LibreWolf") + " on port " + env.GECKO_MCP_PORT);
    Object.assign(process.env,env);
    if (mode === "2") {
      console.log(
        "Configure your stdio MCP client with:\n" +
          JSON.stringify(
            {
              command: process.execPath,
              args: [path.join(__dirname, "server.js")],
              env,
            },
            null,
            2,
          ),
      );
      await rl.question("Press Enter to exit. ");
      return;
    }
    console.log(
      "Use a private tunnel only. Anyone with access can request actions. Review every action.",
    );
    console.log("https://platform.openai.com/settings/organization/tunnels");
    const id = (await rl.question("Tunnel ID: ")).trim();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecko-tunnel-"));
    try {
      initProfile(dir, id);
      process.stdout.write(
        "OpenAI runtime API key (hidden, never use an admin key): ",
      );
      hide = true;
      const secret = (await rl.question("")).trim();
      hide = false;
      rl.close();
      if (!secret || secret.startsWith("sk-admin-"))
        throw Error("A runtime API key is required");
      console.log(
        "\nKeep this window open. Connect in the sidebar, then choose Plugins > Add custom MCP server > Tunnel in ChatGPT. Ctrl+C stops the tunnel.",
      );
      execute(["run", "--profile-dir", dir, "--profile", "gecko"], {
        ...process.env,
        CONTROL_PLANE_API_KEY: secret,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    rl.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
