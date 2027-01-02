// Adapted from the LibreWolf MCP background script. Only the paired window is in scope.
const requests = new Map();
let windowId;
function safeUrl(url) {
  const parsed = new URL(url);
  if (
    !["https:", "http:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  )
    throw Error("Expected a web URL without credentials");
  return parsed;
}
async function target(tabId) {
  let tab = await browser.tabs.get(tabId);
  // New tabs can briefly expose about:blank before their first navigation.
  for (let i = 0; tab.url === "about:blank" && i < 50; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    tab = await browser.tabs.get(tabId);
  }
  if (tab.windowId !== windowId || tab.incognito)
    throw Error("Tab outside paired window");
  if(tab.discarded)throw Error("TAB_DISCARDED");
  safeUrl(tab.url);
  return tab.url;
}
function record(request) {
  if (!paired || request.tabId < 0 || request.incognito || !request.documentUrl)
    return;
  const { tabId, method, type, statusCode, documentUrl } = request;
  const list = requests.get(tabId) || [];
  list.push({
    method,
    type,
    statusCode,
    documentUrl,
    origin: new URL(request.url).origin,
  });
  if (list.length > 100) list.shift();
  requests.set(tabId, list);
}
browser.tabs.onRemoved.addListener((id) => requests.delete(id));
browser.tabs.onUpdated.addListener((id, change) => {
  if (change.url) requests.delete(id);
});
async function runTool(message, upload) {
  const { tool, args, expected } = message;
  const { tabId, url } = args;
  if (url) safeUrl(url);
  if (tabId && (await target(tabId)) !== expected)
    throw Error("Tab changed during review");
  if (pending !== message || !paired) throw Error("Action expired");
  if(message.granted && !hasGrant(message))throw Error("Permission revoked");
  if(message.granted&&["navigate","tabs_create"].includes(tool)&&!await permitted(message))throw Error("PERMISSION_DENIED");
  if(typeof bulkRun==="function" && bulkNames.has(tool))return bulkRun(message);
  switch (tool) {
    case "tabs_list": {
      const tabs = await browser.tabs.query({ windowId });
      return tabs
        .filter((t) => {
          try {
            safeUrl(t.url);
            return !t.incognito;
          } catch {
            return false;
          }
        })
        .map(({ id, title, url, active }) => ({ id, title, url, active }));
    }
    case "tabs_create": {
      const tab = await browser.tabs.create({ windowId, url, active:!args.background });
      if(typeof agentTabs!=="undefined")agentTabs.add(tab.id);
      return { id: tab.id, url };
    }
    case "tabs_activate":
      await browser.tabs.update(tabId, { active: true });
      return { activated: tabId };
    case "tabs_close":
      await browser.tabs.remove(tabId);
      return { closed: tabId };
    case "navigate":
      await browser.tabs.update(tabId, { url });
      return { tabId, url };
    case "history":
      await browser.tabs[
        { back: "goBack", forward: "goForward", reload: "reload" }[args.action]
      ](tabId);
      return { ok: true };
    case "download_model":
      return downloadModel(message);
    case "download":
      if (safeUrl(url).origin !== safeUrl(expected).origin)
        throw Error("Cross-origin download");
      return {
        downloadId: await browser.downloads.download({
          url,
          saveAs: true,
          conflictAction: "uniquify",
        }),
      };
    case "screenshot": {
      const image = await browser.tabs.captureTab(tabId, { format: "png" });
      if ((await target(tabId)) !== expected) throw Error("Page changed");
      return image.split(",")[1];
    }
    case "network_requests":
      return (requests.get(tabId) || [])
        .filter((r) => r.documentUrl === expected)
        .map(({ documentUrl, ...rest }) => rest);
    case "console_logs": {
      const [entry] = await browser.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        files: ["console.js"],
      });
      if ((await target(tabId)) !== expected) throw Error("Page changed");
      return entry.result;
    }
    default: {
      const [entry] = await browser.scripting.executeScript({
        target: { tabId },
        func: pageAction,
        args: [tool, args, expected, upload || null],
      });
      if (!entry?.result || entry.result.failure)
        throw Error(entry?.result?.failure || "Script failed");
      return entry.result;
    }
  }
}
