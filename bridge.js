const { WebSocketServer, WebSocket } = require("ws");
const {
  randomBytes,
  createHmac,
  timingSafeEqual,
  randomUUID,
} = require("node:crypto");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");
const dir = path.join(require("node:os").homedir(), ".gecko-mcp");
function systemLanguage(){
  try {
    const tag=new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale);
    return tag.language==="zh" ? "zh-"+tag.maximize().script : tag.language;
  } catch {return "en";}
}
function pairingPath() {
  const profile = process.env.GECKO_MCP_PROFILE;
  if (profile && !["Firefox", "LibreWolf"].includes(profile))
    throw Error("Unknown Gecko MCP profile");
  if (profile) return path.join(dir, "pairing-" + profile + ".key");
  const legacy = path.join(dir, "pairing.key");
  const wolf = path.join(dir, "pairing-LibreWolf.key");
  const { existsSync } = require("node:fs");
  return !existsSync(legacy) && existsSync(wolf) ? wolf : legacy;
}

function getKey(setup) {
  const keyPath = pairingPath();
  if (setup) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(keyPath, randomBytes(32).toString("hex"), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  const key =
    (!setup && process.env.GECKO_MCP_KEY) ||
    readFileSync(keyPath, "utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid pairing key");
  return key;
}

function bridge(key, port, onPrompt, onListening, shared) {
  const host = "127.0.0.1";
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid port");
  const wss = new WebSocketServer({
    host,
    port,
    path: "/bridge",
    maxPayload: 12 * 1024 * 1024,
    verifyClient: ({ origin, req }) =>
      req.headers.host === host + ":" + port &&
      ((shared && origin === undefined && (req.headers["x-gecko-model"] === "1" ||
        (shared.validators && /^[a-f0-9]{64}$/.test(req.headers["x-gecko-relay"])))) || /^moz-extension:\/\/[a-f0-9-]+$/i.test(origin)),
  });
  if (shared) wss.on("error", error => {
    if (error.code !== "EADDRINUSE") throw error;
    shared.busy();
  });
  if (onListening) wss.once("listening", onListening);
  wss.on("listening", () =>
    console.error("Gecko MCP listening on " + host + ":" + port),
  );
  let peer, job, transfer;
  const queue = [];
  function dispatch() {
    if (job || !queue.length || peer?.readyState !== WebSocket.OPEN) return;
    job = queue.shift();
    clearTimeout(job.timer);
    const { id, token, tool, args } = job;
    job.timer = setTimeout(() => cancel(id), 120000);
    peer.send(JSON.stringify({ id: token, tool, args }));
  }
  const mac = (data) =>
    createHmac("sha256", Buffer.from(key, "hex")).update(data).digest();
  function finish(error, value) {
    if (!job) return;
    clearTimeout(job.timer);
    const { resolve, reject } = job;
    job = null;
    if (error) reject(Error(String(error)));
    else resolve(value);
    dispatch();
  }
  function finishTransfer(error,value){
    const t=transfer;
    transfer=null;
    clearTimeout(t.timer);
    if(error)t.reject(Error(error));else t.resolve(value);
  }
  function cancel(id) {
    if(transfer && transfer.id===id){
      peer?.send(JSON.stringify({cancel:transfer.token}));
      finishTransfer("Download cancelled or timed out");
      return;
    }
    const index = queue.findIndex(entry => entry.id === id);
    if (index >= 0) {
      const [entry] = queue.splice(index, 1);
      clearTimeout(entry.timer);
      entry.reject(Error("Queued request cancelled or timed out"));
    } else if (job && job.id === id) {
      peer?.send(JSON.stringify({ cancel: job.token }));
      finish("Request cancelled or timed out");
    }
  }
  wss.on("connection", (socket, req) => {
    socket.on("error", () => socket.terminate());
    if (shared && req.headers.origin === undefined) {
      if (wss.clients.size > 8) return socket.close(1008, "Busy");
      const token = req.headers["x-gecko-relay"];
      const session = token && shared.validators ? {token, validators: shared.validators} : undefined;
      return require("./model-relay").serve(socket,key,shared.validate,call,cancel,session);
    }
    if (peer || wss.clients.size > 8) return socket.close(1008, "Busy");
    const challenge = randomBytes(32).toString("hex");
    const timer = setTimeout(() => socket.terminate(), 5000);
    socket.on("close", () => {
      clearTimeout(timer);
      if (socket === peer) {
        peer = null;
        if(transfer)finishTransfer("Browser disconnected");
        finish("Browser disconnected");
        for (const entry of queue.splice(0)) {
          clearTimeout(entry.timer);
          entry.reject(Error("Browser disconnected"));
        }
      }
    });
    // Send only a language hint, without the region.
    socket.send(JSON.stringify({ challenge, language:systemLanguage() }));
    socket.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (peer !== socket) {
          if (
            peer ||
            !/^[a-f0-9]{64}$/.test(msg.nonce) ||
            !timingSafeEqual(
              mac("browser:" + challenge + msg.nonce),
              Buffer.from(msg.proof, "hex"),
            )
          )
            return socket.close(1008, "Pairing failed");
          clearTimeout(timer);
          peer = socket;
          socket.send(
            JSON.stringify({
              proof: mac("server:" + challenge + msg.nonce).toString("hex"),
            }),
          );
          return;
        }
        if (typeof msg.prompt === "string") onPrompt(msg.prompt.slice(0, 8000));
        else if(job&&msg.reviewing===job.token)job.review={windowId:msg.windowId,version:msg.version};
        else if(job&&msg.running===job.token)job.review=null;
        else if(job && !transfer && msg.transferring===job.token && ["download","download_model","download_images","download_documents","export_page"].includes(job.tool)){
          transfer=job;
          job=null;
          clearTimeout(transfer.timer);
          const id=transfer.id;
          transfer.timer=setTimeout(()=>cancel(id),86400000);
          dispatch();
        }
        else if(transfer && msg.id===transfer.token)finishTransfer(msg.error,msg.result);
        else if (job && msg.id === job.token) finish(msg.error, msg.result);
      } catch {
        socket.close(1008, "Invalid message");
      }
    });
  });
  function call(id, tool, args) {
    if (!peer || peer.readyState !== WebSocket.OPEN)
      throw Error("Open Gecko MCP sidebar and pair");
    if (transfer?.id === id || job?.id === id || queue.some(entry => entry.id === id))
      throw Error("Duplicate active request ID");
    if(tool==="get_status"&&job?.review)return Promise.resolve({...job.review,port,connected:true,waiting:true,tool:job.tool});
    if (queue.length >= 16) throw Error("Browser queue full");
    return new Promise((resolve, reject) => {
      queue.push({
        id, token: randomUUID(), tool, args, resolve, reject,
        timer: setTimeout(() => cancel(id), 30000),
      });
      dispatch();
    });
  }
  return {
    call,
    cancel,
    close() {
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}
module.exports = { getKey, bridge, systemLanguage };
