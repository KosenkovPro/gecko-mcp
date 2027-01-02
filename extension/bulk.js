"use strict";
const bulkNames = new Set(
  geckoTools
    .slice(geckoTools.findIndex((t) => t.name === "get_status"))
    .map((t) => t.name),
);
const jobs = new Map(),
  agentTabs = new Set(),
  fileCache = new Map();
let rules = [],
  epoch = 0,
  lastFailure = null;
const diagnostics = ["get_status", "get_permissions", "get_capabilities"];
const jobControls = [
  "get_job_status",
  "get_job_result",
  "pause_job",
  "cancel_job",
];
const groupsByTool = {
  read_page: "text",
  snapshot: "structure",
  get_page_info: "info",
  get_dom: "structure",
  get_html: "html",
  get_links: "links-list",
  get_documents: "documents",
  get_images: "images",
  query_elements: "extract",
  extract_data: "extract",
  scroll: "scroll",
  tabs_create: "new-tab",
  tabs_activate: "activate",
  tabs_close: "close-agent-tab",
  history: "history",
  navigate: "links",
  screenshot: "capture",
  download_images: "save-images",
  download_documents: "save-documents",
};
function ruleFor(msg) {
  const a = msg.args,
    tool = msg.tool,
    job = tool === "start_job" || tool === "load_all";
  const group = job ? a.mode || "button" : groupsByTool[tool];
  if (
    !group ||
    !msg.expected ||
    (tool === "tabs_close" && !agentTabs.has(a.tabId))
  )
    return null;
  const u = safeUrl(msg.expected || a.url);
  if (u.protocol !== "https:") return null;
  const spec = { origin: u.origin, group };
  if (job)
    Object.assign(spec, {
      path: u.pathname,
      button: a.buttonSelector,
      label: a.expectedLabel,
      items: a.itemSelector,
      fields: a.fields,
      delayMs: a.delayMs || 2000,
      maxIterations: a.maxIterations || 100,
      stopWhenNoChanges: a.stopWhenNoChanges !== false,
    });
  if (a.source)
    Object.assign(spec, {
      source: a.source,
      selector: a.selector,
      folder: a.folder,
      limit: a.limit || 20,
    });
  if (tool === "history") {
    spec.action = a.action;
    spec.path = u.pathname;
  }
  if (["navigate", "tabs_create"].includes(tool)) {
    if (safeUrl(a.url).origin !== u.origin) return null;
    spec.path = u.pathname;
    spec.background = a.background === true;
  }
  if (tool === "extract_data" || tool === "query_elements")
    Object.assign(spec, {
      selector: a.containerSelector || a.selector,
      fields: a.fields,
    });
  return JSON.parse(JSON.stringify(spec));
}
// Collection presets are granted by the paired sidebar, never by an MCP request.
function collectionMatch(msg,spec) {
  if(!spec||!rules.some(r=>r.spec.group==="collection"&&r.spec.origin===spec.origin&&
      r.tab==null&&(r.scope==="session"||(r.scope==="remember"&&nativeSession&&r.port===portNumber))))return false;
  const a=msg.args;
  switch(msg.tool){
    case "read_page":case "snapshot":case "get_page_info":case "get_dom":
    case "get_links":case "get_documents":case "get_images":case "query_elements":
    case "extract_data":case "scroll":case "tabs_close":case "navigate":return true;
    case "tabs_create":return !!a.sourceTabId&&a.background===true;
    case "download_documents":return a.source===spec.origin;
    case "download_images":return !!a.source&&/^https:\/\//.test(a.source);
    case "load_all":case "start_job":
      return a.mode==="scroll"||((!a.mode||a.mode==="button")&&
        /^(показать ещ[её]|загрузить ещ[её]|показать больше|load more|show more)$/i.test(a.expectedLabel||"")&&
        !/checkout|payment|\/cart\b|\/pay\b/i.test(spec.path));
    default:return false;
  }
}
function ruleMatch(msg) {
  const spec = ruleFor(msg);
  if(collectionMatch(msg,spec))return true;
  return (
    !!spec &&
    rules.some(
      (r) =>
        (r.scope !== "remember" || (nativeSession && r.port === portNumber)) &&
        JSON.stringify(r.spec) === JSON.stringify(spec) &&
        (r.tab == null || r.tab === (msg.args.tabId || msg.args.sourceTabId)),
    )
  );
}
const rulesReady = browser.storage.local
  .get("collectionRules")
  .then((s) => {
    if (Array.isArray(s.collectionRules))
      rules = s.collectionRules.filter(
        (r) => r?.scope === "remember" && r.spec?.origin && r.tab == null,
      );
  })
  .catch(() => {});
function resetBulkJobs() {
  epoch++;
  for (const j of jobs.values()) j.state = "cancelled";
  jobs.clear();
  fileCache.clear();
  if (activeTransfer && bulkNames.has(activeTransfer.msg.tool))
    activeTransfer.controller.abort();
}
function resetBulk(all = false) {
  resetBulkJobs();
  rules = all ? [] : rules.filter((r) => r.scope === "remember");
  if (all) agentTabs.clear();
}
async function persistRules() {
  try {
    await browser.storage.local.set({
      collectionRules: rules.filter((r) => r.scope === "remember"),
    });
  } catch {
    rules = [];
    statusText("RULE_STORAGE_FAILED");
    return;
  }
  statusText(status);
}
browser.tabs.onRemoved.addListener((id) => {
  agentTabs.delete(id);
  rules = rules.filter((r) => r.tab !== id);
  for (const [key, j] of jobs)
    if (j.msg.args.tabId === id) {
      j.state = "cancelled";
      jobs.delete(key);
    }
});
function jobView(j) {
  return {
    jobId: j.id,
    state: j.state,
    reason: j.reason,
    iterations: j.iterations,
    found: j.rows.size,
    elapsedMs: (j.end || Date.now()) - j.start,
  };
}
async function collectInTab(msg, tool, a, step = false, check = () => {}) {
  const ticket = epoch;
  if ((await target(a.tabId)) !== msg.expected) throw Error("PAGE_CHANGED");
  if (ticket !== epoch || !paired || (msg.granted && !hasGrant(msg)))
    throw Error("PERMISSION_DENIED");
  check();
  const [entry] = await browser.scripting.executeScript({
    target: { tabId: a.tabId },
    func: collectDOM,
    args: [tool, a, msg.expected, step],
  });
  if (!entry?.result) throw Error(entry?.error?.message || "ELEMENT_NOT_FOUND");
  if (ticket !== epoch || !paired || (msg.granted && !hasGrant(msg)))
    throw Error("PERMISSION_DENIED");
  if ((await target(a.tabId)) !== msg.expected) throw Error("PAGE_CHANGED");
  return entry.result;
}
const pauseMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function runCollection(j) {
  const { msg } = j,
    a = msg.args,
    run = j.run,
    generation = epoch,
    deadline = Date.now() + (a.timeoutMs || 300000);
  const check = () => {
    if (
      j.run !== run ||
      j.state !== "running" ||
      epoch !== generation ||
      !paired ||
      (msg.granted && !ruleMatch(msg))
    )
      throw Error("CANCELLED");
    if (Date.now() >= deadline) throw Error("TIME_LIMIT");
  };
  try {
    let idle = 0;
    while (true) {
      check();
      const before = j.rows.size;
      let offset = 0;
      do {
        check();
        const data = await collectInTab(msg, "collect", {
          ...a,
          offset,
          limit: 200,
        });
        check();
        if (data.reason) throw Error(data.reason);
        for (const row of data.rows) {
          const raw = JSON.stringify(row),
            key = row._id || raw;
          if (!j.rows.has(key)) j.size += raw.length;
          else j.size += raw.length - JSON.stringify(j.rows.get(key)).length;
          if (j.size > 8000000 || j.rows.size >= 20000)
            throw Error("RESULT_TRUNCATED");
          j.rows.set(key, row);
        }
        offset = data.next;
      } while (offset != null);
      if (!j.rows.size && a.mode !== "expand") throw Error("ELEMENT_NOT_FOUND");
      if (j.iterations >= (a.maxIterations || 100))
        throw Error("ITERATION_LIMIT");
      if (
        j.iterations &&
        j.rows.size === before &&
        (a.stopWhenNoChanges !== false || a.mode === "expand")
      ) {
        if (++idle >= 3) throw Error("NO_CHANGES");
        await pauseMs(a.delayMs || 2000);
        continue;
      }
      idle = 0;
      if (a.mode === "expand" && j.iterations) throw Error("EXPANDED");
      check();
      const data = await collectInTab(
        msg,
        "collect",
        { ...a, offset: 0, limit: 1 },
        true,
        check,
      );
      check();
      if (data.reason === "BUTTON_HIDDEN" && a.stopWhenHidden === false) {
        await pauseMs(a.delayMs || 2000);
        continue;
      }
      if (data.reason) throw Error(data.reason);
      j.iterations++;
      await pauseMs(a.delayMs || 2000);
    }
  } catch (e) {
    if (j.run !== run || j.state !== "running") return;
    j.reason = e.message;
    j.state =
      e.message === "USER_VERIFICATION_REQUIRED"
        ? "paused"
        : [
              "EXPANDED",
              "ALREADY_OPEN",
              "NO_CHANGES",
              "BUTTON_HIDDEN",
              "ITERATION_LIMIT",
              "TIME_LIMIT",
            ].includes(e.message)
          ? "done"
          : "stopped";
    j.end = Date.now();
  }
}
async function bulkRun(msg) {
  const { args: a, tool } = msg;
  if (diagnostics.includes(tool)) {
    const current = geckoTools.map((t) => t.name);
    if (tool === "get_capabilities")
      return {
        tools: current,
        groups: groupsByTool,
        downloadRoot: "Downloads/Gecko-MCP",
      };
    if (tool === "get_permissions")
      return {
        rules,
        grants: [...grants].map(([k, v]) => [k, [...v]]),
        remembered: savedAccess,
        default: "PERMISSION_REQUIRED",
      };
    return {
      connected: paired,
      ...(typeof geckoDevBuild === 'string' ? {devBuild:geckoDevBuild, devAutoReload:(await browser.storage.local.get("geckoDevAutoReload")).geckoDevAutoReload!==false, devReconnect:nativeSession && savedPort===portNumber} : {}),
      version: browser.runtime.getManifest().version,
      windowId,
      port: portNumber,
      profile:
        portNumber === 8978
          ? "Firefox"
          : portNumber === 8977
            ? "LibreWolf"
            : "custom",
      lastFailure,
      waiting: waiting && pending !== msg,
      transfer: activeTransfer?.phase,
      jobs: [...jobs.values()].map(jobView),
    };
  }
  if (tool === "start_job" || tool === "load_all") {
    if (msg.granted && !ruleMatch(msg)) throw Error("PERMISSION_DENIED");
    if (a.mode !== "scroll" && (!a.buttonSelector || !a.expectedLabel))
      throw Error("BUTTON_RULE_REQUIRED");
    if (a.keyField && !Object.hasOwn(a.fields || {}, a.keyField))
      throw Error("INVALID_KEY_FIELD");
    if (
      [...jobs.values()].some(
        (j) =>
          j.msg.args.tabId === a.tabId &&
          ["running", "paused"].includes(j.state),
      )
    )
      throw Error("TAB_BUSY");
    if (jobs.size >= 16) {
      const old = [...jobs.values()].find((j) => j.end && j.state !== "paused");
      if (!old) throw Error("JOB_LIMIT");
      jobs.delete(old.id);
    }
    const j = {
      id: crypto.randomUUID(),
      msg,
      rows: new Map(),
      iterations: 0,
      size: 0,
      state: "running",
      start: Date.now(),
      run: 1,
    };
    jobs.set(j.id, j);
    void runCollection(j);
    return jobView(j);
  }
  if (a.jobId) {
    const j = jobs.get(a.jobId);
    if (!j) throw Error("JOB_NOT_FOUND");
    if (tool === "get_job_result") {
      const start = a.offset || 0,
        rows = [...j.rows.values()].slice(start, start + (a.limit || 100));
      return {
        ...jobView(j),
        rows,
        next: start + rows.length < j.rows.size ? start + rows.length : null,
      };
    }
    if (tool === "cancel_job" || tool === "pause_job") {
      if (j.state === "running" || j.state === "paused") {
        j.run++;
        j.end = Date.now();
        j.state = tool === "cancel_job" ? "cancelled" : "paused";
      }
    }
    if (tool === "resume_job" && j.state === "paused") {
      j.run++;
      j.state = "running";
      j.reason = null;
      j.end = null;
      void runCollection(j);
    }
    return jobView(j);
  }
  if (tool.startsWith("download_") || tool === "export_page")
    return saveCollection(msg);
  const result = await collectInTab(msg, tool, a);
  if (result.reason) throw Error(result.reason);
  if (tool === "get_page_info") {
    const tab = await browser.tabs.get(a.tabId);
    return {
      ...result,
      active: tab.active,
      discarded: tab.discarded,
      status: tab.status,
    };
  }
  return result;
}

function safePart(s) {
  if (
    !/^[a-zA-Z0-9_-]{1,48}$/.test(s) ||
    /^(con|nul|prn|aux|com\d|lpt\d)$/i.test(s)
  )
    throw Error("INVALID_FOLDER");
  return s;
}
async function saveCollection(msg) {
  const { args: a, tool } = msg,
    folder = "Gecko-MCP/" + safePart(a.folder || "exports") + "/";
  const version = epoch,
    t = beginTransfer(msg),
    signal = t.controller.signal;
  const verify = async () => {
    signal.throwIfAborted();
    if (
      (await target(a.tabId)) !== msg.expected ||
      version !== epoch ||
      !paired ||
      (msg.granted && !ruleMatch(msg))
    )
      throw Error("PERMISSION_DENIED");
    signal.throwIfAborted();
  };
  try {
    await verify();
    if (tool === "export_page") {
      let blob;
      if (a.format === "png") {
        const uri = await browser.tabs.captureTab(a.tabId, { format: "png" });
        blob = new Blob(
          [Uint8Array.from(atob(uri.split(",")[1]), (c) => c.charCodeAt(0))],
          { type: "image/png" },
        );
      } else {
        const result = await collectInTab(msg, tool, a);
        if (result.reason) throw Error(result.reason);
        const body =
          a.format === "html"
            ? '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
              result.html
            : a.format === "json"
              ? JSON.stringify(result)
              : result.text;
        blob = new Blob([body], { type: "text/plain" });
      }
      enforceLimit(blob.size, await readLimit());
      await verify();
      const saved = await saveVerified(
        blob,
        folder + crypto.randomUUID() + "." + a.format,
        a.format,
        signal,
        t,
      );
      return { ...saved, relativePath: folder + saved.filename };
    }
    const src = safeUrl(a.source),
      page = safeUrl(msg.expected);
    if (
      src.protocol !== "https:" ||
      page.protocol !== "https:" ||
      src.origin !== a.source ||
      src.search ||
      src.hash
    )
      throw Error("EXPECTED_HTTPS_ORIGIN");
    const pdf = tool === "download_documents",
      prefix = safePart(a.prefix || "asset");
    if (pdf && src.origin !== page.origin)
      throw Error("DOCUMENT_ORIGIN_MISMATCH");
    const batch = await collectInTab(
      msg,
      pdf ? "get_documents" : "get_images",
      { ...a, limit: a.limit || 20 },
    );
    if (batch.reason) throw Error(batch.reason);
    const files = [],
      seen = new Set();
    for (const row of batch.rows) {
      await verify();
      const url = pdf ? row.href : row.currentSrc || row.src;
      if (!url || safeUrl(url).origin !== src.origin) {
        files.push({ error: "SOURCE_NOT_ALLOWED" });
        continue;
      }
      if (seen.has(url)) continue;
      seen.add(url);
      const cacheKey = JSON.stringify([page.origin, folder, prefix, url]);
      try {
        const hit = fileCache.get(cacheKey);
        if (hit) {
          const [item] = await browser.downloads.search({ id: hit.downloadId });
          if (
            item?.exists &&
            item.state === "complete" &&
            item.fileSize === hit.bytes
          ) {
            files.push({ ...hit, reused: true });
            continue;
          }
        }
        await verify();
        const res = await fetch(url, {
          signal,
          credentials: pdf ? "include" : "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: "no-store",
        });
        const mime = res.headers
          .get("content-type")
          ?.split(";")[0]
          .trim()
          .toLowerCase();
        const format = pdf
          ? mime === "application/pdf"
            ? "pdf"
            : null
          : { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[
              mime
            ];
        if (
          res.status !== 200 ||
          !res.body ||
          !["pdf", "png", "jpg", "webp"].includes(format)
        )
          throw Error("DOWNLOAD_FAILED");
        t.size = 0;
        t.touch();
        const saved = await receiveFile(
          res,
          t,
          format,
          folder + prefix + "-" + crypto.randomUUID() + "." + format,
          verify,
        );
        const file = { ...saved, relativePath: folder + saved.filename };
        fileCache.set(cacheKey, file);
        files.push(file);
      } catch (e) {
        if (signal.aborted) throw e;
        files.push({ error: "DOWNLOAD_FAILED", detail: e.message });
      }
    }
    return { files, next: batch.next, total: batch.total };
  } finally {
    endTransfer(t);
  }
}
