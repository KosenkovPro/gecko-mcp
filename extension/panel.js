const ui = (id) => document.getElementById(id);
const statusText = (text) => (ui("status").textContent = text);
let socket,
  paired = false,
  pending;
const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const bytes = (value) =>
  Uint8Array.from(value.match(/../g), (b) => parseInt(b, 16));
const encode = (text) => new TextEncoder().encode(text);
function clearReview() {
  pending = null;
  ui("review").hidden = true;
  ui("file").value = "";
  ui("details").textContent = ui("target").textContent = "";
}
function disconnect(reason) {
  endChat();
  socket?.close();
  socket = null;
  paired = false;
  clearReview();
  requests.clear();
  browser.webRequest.onCompleted.removeListener(record);
  ui("manual").hidden = false;
  ui("exchange").hidden = true;
  ui("command").value = "";
  resetOutput();
  ui("connect").hidden = false;
  ui("stop").hidden = ui("prompt").hidden = true;
  statusText(reason);
}
ui("stop").onclick = () => disconnect("Disconnected");
ui("connect").onsubmit = async (event) => {
  event.preventDefault();
  ui("chat").hidden = ui("manual").hidden = ui("connect").hidden = true;
  ui("stop").hidden = false;
  statusText("Connecting…");
  const secret = ui("key").value;
  const port = Number(ui("port").value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    return disconnect("Invalid port");
  ui("key").value = "";
  const ws = (socket = new WebSocket("ws://127.0.0.1:" + port + "/bridge"));
  setTimeout(() => {
    if (socket === ws && !paired) disconnect("Pairing timed out");
  }, 8000);
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  let challenge, key;
  ws.onclose = () => {
    if (ws === socket)
      disconnect("Disconnected. Check the server, port and key.");
  };
  ws.onmessage = async (event) => {
    if (ws !== socket) return;
    try {
      const msg = JSON.parse(event.data);
      if (!challenge) {
        if (!/^[a-f0-9]{64}$/.test(msg.challenge)) throw Error();
        challenge = msg.challenge;
        key = await crypto.subtle.importKey(
          "raw",
          bytes(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign", "verify"],
        );
        const proof = await crypto.subtle.sign(
          "HMAC",
          key,
          encode("browser:" + challenge + nonce),
        );
        ws.send(JSON.stringify({ nonce, proof: hex(proof) }));
      } else if (!paired) {
        if (
          !(await crypto.subtle.verify(
            "HMAC",
            key,
            bytes(msg.proof),
            encode("server:" + challenge + nonce),
          ))
        )
          throw Error();
        const win = await browser.windows.getCurrent();
        if (ws !== socket || win.incognito) throw Error();
        windowId = win.id;
        paired = true;
        browser.webRequest.onCompleted.addListener(record, {
          urls: ["http://*/*", "https://*/*"],
          windowId,
        });
        statusText("Connected · this window only");
        ui("prompt").hidden = false;
      } else if (msg.cancel) {
        if (pending?.id === msg.cancel) clearReview();
      } else {
        await reviewCommand(msg);
      }
    } catch {
      if (ws === socket) disconnect("Connection failed");
    }
  };
};
function reply(msg, result, error) {
  if (!msg || pending !== msg) return;
  if (!socket) {
    clearReview();
    ui("output").hidden = false;
    if (!error && msg.tool === "screenshot") {
      ui("image").src = "data:image/png;base64," + result;
      ui("image").hidden = false;
    } else ui("result").value = error || JSON.stringify(result, null, 2);
    statusText(error || "Completed · " + msg.tool);
    if (chatSession) chatResult(msg, error, result);
    return;
  }
  const data = JSON.stringify({ id: msg.id, result, error });
  socket.send(
    data.length > 10000000
      ? JSON.stringify({ id: msg.id, error: "Result too large" })
      : data,
  );
  clearReview();
  statusText(error || "Completed · " + msg.tool);
}
ui("reject").onclick = () => reply(pending, null, "Denied by user");
ui("allow").onclick = async () => {
  const msg = pending;
  if (!msg || !paired || ui("review").hidden) return;
  ui("review").hidden = true;
  try {
    let upload;
    if (msg.tool === "upload_file") {
      const file = ui("file").files[0];
      if (!file || file.size > 5242880)
        throw Error("Pick one file up to 5 MiB");
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      upload = { name: file.name, type: file.type, data };
    }
    if (pending === msg) reply(msg, await runTool(msg, upload));
  } catch (e) {
    reply(msg, null, String(e));
  }
};
ui("prompt").onsubmit = (event) => {
  event.preventDefault();
  socket.send(JSON.stringify({ prompt: ui("task").value }));
  ui("task").value = "";
  statusText("Queued · retrieve browser_task in your MCP client");
};

async function reviewCommand(msg) {
  if (pending) throw Error("Review the current command first");
  validateCommand(msg);
  pending = msg;
  try {
    if (msg.args.url) msg.args.url = safeUrl(msg.args.url).href;
    if (msg.args.tabId) msg.expected = await target(msg.args.tabId);
    if (pending !== msg) return;
    ui("name").textContent = msg.tool;
    ui("target").textContent = msg.expected || "This window";
    ui("details").textContent = JSON.stringify(msg.args, null, 2).replace(
      /[\u202a-\u202e\u2066-\u2069]/g,
      "�",
    );
    ui("file").hidden = msg.tool !== "upload_file";
    ui("review").hidden = false;
  } catch (e) {
    reply(msg, null, String(e));
  }
}
function resetOutput() {
  ui("output").hidden = ui("image").hidden = true;
  ui("image").removeAttribute("src");
  ui("result").value = "";
  ui("insert").hidden = true;
}
ui("manual").onclick = async () => {
  ui("chat").hidden = true;
  ui("manualSteps").hidden = false;
  ui("manual").hidden = ui("connect").hidden = true;
  try {
    const win = await browser.windows.getCurrent();
    if (win.incognito) throw Error("Private window");
    windowId = win.id;
    paired = true;
    browser.webRequest.onCompleted.addListener(record, {
      urls: ["http://*/*", "https://*/*"],
      windowId,
    });
    ui("instructions").value = chatInstructions();
    ui("stop").hidden = ui("exchange").hidden = false;
    statusText("Manual · no connection to chat");
  } catch (e) {
    disconnect(String(e));
  }
};
ui("import").onsubmit = async (event) => {
  event.preventDefault();
  if (!paired || socket || pending) return;
  resetOutput();
  try {
    const cmd = parseCommand(ui("command").value);
    ui("command").value = "";
    await reviewCommand(cmd);
  } catch (e) {
    statusText(String(e));
  }
};
for (const id of ["instructions", "result"])
  ui(id).onclick = () => {
    if (ui(id).readOnly) ui(id).select();
  };
