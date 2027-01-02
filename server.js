#!/usr/bin/env node
// Adapted from KosenkovPro/librewolf-source mcp-server/server.js (MPL-2.0).
"use strict";
// The tunnel runtime key belongs to the parent process only.
delete process.env.CONTROL_PLANE_API_KEY;
const readline = require("node:readline");
const { bridge, getKey } = require("./bridge");
const TOOLS = require("./extension/tools");
const ajv = new (require("ajv"))({ ownProperties: true });
const validators = new Map(
  TOOLS.map((t) => [t.name, ajv.compile(t.inputSchema)]),
);
if (process.env.GECKO_MCP_PORT === "8978" && !process.env.GECKO_MCP_PROFILE)
  process.env.GECKO_MCP_PROFILE = "Firefox";
if (process.argv.includes("--pair")) {
  console.log(getKey(true));
  process.exit(0);
}
const taskQueue = [];
let key;
try {
  key = getKey(!process.env.GECKO_MCP_KEY);
} catch {
  console.error("Set up Gecko MCP first with node server.js --pair");
  process.exit(1);
}
const port = Number(process.env.GECKO_MCP_PORT || 8977);
const relayOnlyRequested = process.env.GECKO_MCP_RELAY_ONLY === "1";
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid port");
let relayOnly = relayOnlyRequested;
let available = relayOnly ? TOOLS.filter(t => t.name === "download_model") : TOOLS;
let ready;
const started = new Promise(resolve => { ready = resolve; });
if (relayOnly) ready();
let connection = relayOnly ? require("./model-relay").client(key,port) : bridge(
  key,
  port,
  (text) => {
    if (taskQueue.length >= 10) taskQueue.shift();
    taskQueue.push(text);
  },
  () => {
    ready();
    // A competing process that failed to bind must not replace the registered host.
    if (process.env.GECKO_MCP_KEY || ![8977,8978].includes(port) ||
        process.env.GECKO_MCP_NATIVE === "0") return;
    try { require("./gecko-mcp-native").install(); }
    catch(e) { console.error("Native quick connect setup failed:",e.code || e.name); }
  },
  {
    validators,
    validate: validators.get("download_model"),
    async busy() {
      relayOnly = true;
      const relay = require("./model-relay");
      connection = relay.client(key, port, true);
      try {
        const names = await connection.call(Symbol("discover"), null, {});
        available = TOOLS.filter(tool => names.includes(tool.name));
      } catch (error) {
        available = [];
        if (/Unexpected server response: 40[13]/.test(error.message)) {
          connection = relay.client(key, port);
          available = TOOLS.filter(t => t.name === "download_model");
          console.error("Legacy owner on port " + port + " supports only download_model");
        } else console.error("Gecko MCP discovery failed:", error.message);
      }
      ready();
    },
  },
);
const PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
const DEFAULT_PROTOCOL_VERSION = PROTOCOL_VERSIONS[0];

/** Writes a message of the protocol on the standard output. */
function sendMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

/** The answer of the protocol to a request. */
function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

/** The answer of the protocol to a request that failed. */
function sendError(id, code, message) {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

/** Handles a message of the protocol of the agents. */
async function handleRequest(message) {
  await started;
  const { id, method, params } = message;

  if (id === undefined && method !== "notifications/cancelled") return;
  switch (method) {
    case "initialize": {
      const wanted = params && params.protocolVersion;
      const version = PROTOCOL_VERSIONS.includes(wanted)
        ? wanted
        : DEFAULT_PROTOCOL_VERSION;
      sendResult(id, {
        protocolVersion: version,
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: "gecko-mcp", version: require("./package.json").version },
      });
      return;
    }

    case "notifications/initialized":
      return;
    case "notifications/cancelled":
      if (method === "notifications/cancelled")
        connection.cancel(params?.requestId);
      return;

    case "ping":
      sendResult(id, {});
      return;

    case "tools/list":
      sendResult(id, { tools: available });
      return;

    case "tools/call": {
      const name = params && params.name;
      const args = (params && params.arguments) || {};

      try {
        const validate = validators.get(name);
        if (!available.some(tool => tool.name === name) || !validate || !validate(args))
          throw Error("Unknown tool or invalid arguments");
        const result = await connection.call(id, name, args);
        if (name === "get_status"&&result&&typeof result==="object")result.serverVersion=require("./package.json").version;
        if (name === "screenshot") {
          sendResult(id, {
            content: [{ type: "image", mimeType: "image/png", data: result }],
          });
          return;
        }
        sendResult(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        });
      } catch (error) {
        let detail = error.message;
        const code=/Open Gecko|not paired|disconnected/i.test(detail)?"BROWSER_DISCONNECTED":
          /timed out/i.test(detail)?"APPROVAL_TIMEOUT":/Denied|revoked/i.test(detail)?"PERMISSION_DENIED":
          /Element not found/i.test(detail)?"ELEMENT_NOT_FOUND":/Page changed|Tab changed/i.test(detail)?"PAGE_CHANGED":
          /too large/i.test(detail)?"RESULT_TRUNCATED":detail.match(/(?:^|: )([A-Z][A-Z_]{3,})$/)?.[1]||"BROWSER_ERROR";
        if(name==="get_status"&&code==="BROWSER_DISCONNECTED"){
          sendResult(id,{content:[{type:"text",text:JSON.stringify({connected:false,port,code,serverVersion:require("./package.json").version})}]});return;
        }
        if (name === "download_model") {
          const profile = process.env.GECKO_MCP_PROFILE || (port === 8977 ? "LibreWolf" : "Gecko");
          if (detail.includes("Open Gecko MCP sidebar and pair"))
            detail = "Server running, browser not paired. Open Alt+M, connect " + profile +
              " on port " + port + " and enable Sketchfab GLB for this session or approve the request.";
          else if (relayOnly && /Unexpected server response: 40[13]|ECONNREFUSED/.test(detail))
            detail = "Update or restart the local Gecko MCP server for " + profile +
              " on port " + port + " and reconnect in Alt+M. " + detail;
          else if (detail.includes("timed out"))
            detail += ". Check Alt+M for a pending approval and Downloads before retrying.";
        }
        sendResult(id, {
          content: [
            {
              type: "text",
              text: name==="download_model" ? "The browser could not do it: "+detail : JSON.stringify({code,detail}),
            },
          ],
          isError: true,
        });
      }
      return;
    }

    case "prompts/list":
      sendResult(id, {
        prompts: [
          {
            name: "browser_task",
            description:
              "Gives the task that the user wrote in the console of the browser.",
            arguments: [],
          },
        ],
      });
      return;

    case "prompts/get": {
      if (params?.name !== "browser_task")
        return sendError(id, -32602, "Unknown prompt");
      const text = taskQueue.shift() || "";
      sendResult(id, {
        description: "The task of the user",
        messages: [
          {
            role: "user",
            content: { type: "text", text },
          },
        ],
      });
      return;
    }

    case "resources/list":
      sendResult(id, { resources: [] });
      return;

    default:
      if (id !== undefined) {
        sendError(id, -32601, `Unknown method: ${method}`);
      }
  }
}

/** The line of the standard input is a message of the protocol. */
const lines = readline.createInterface({ input: process.stdin });

lines.on("line", async (line) => {
  const text = line.trim();
  if (!text) {
    return;
  }

  let message;
  try {
    message = JSON.parse(text);
  } catch (error) {
    sendError(null, -32700, "The message is not a valid json");
    return;
  }

  try {
    if (
      !message ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string"
    )
      return sendError(null, -32600, "Invalid request");
    await handleRequest(message);
  } catch (error) {
    if (message.id !== undefined) {
      sendError(message.id, -32603, String(error.message || error));
    }
  }
});

lines.on("close", () => connection.close());
