// Included only in unpacked development builds.
"use strict";
function monitorDevelopmentBuild(current, api) {
  let checking = false, restarting = false;
  return async () => {
    if (checking || restarting || api.busy()) return;
    checking = true;
    try {
      if (api.enabled && !await api.enabled()) return;
      const next = await api.read();
      if (!/^[a-f0-9]{32}$/.test(next) || next === current || api.busy()) return;
      // Do not loop if Firefox keeps the previous script in its startup cache.
      if ((await api.previous()) === next || api.busy()) return;
      await api.remember(next);
      if ((api.enabled && !await api.enabled()) || api.busy()) {
        await api.remember(null);
        return;
      }
      restarting = true;
      api.reload();
    } finally {
      checking = false;
    }
  };
}

if (typeof module !== "undefined") module.exports = monitorDevelopmentBuild;
else {
  const key = "geckoLocalReloadAttempt";
  const poll = monitorDevelopmentBuild(geckoDevBuild, {
    enabled: async () => (await browser.storage.local.get("geckoDevAutoReload")).geckoDevAutoReload !== false,
    busy: () => !!pending || !!activeTransfer || waiting ||
      [...jobs.values()].some(j => ["running", "paused"].includes(j.state)),
    async read() {
      const url = browser.runtime.getURL("dev-build.json");
      const response = await fetch(url, {cache:"no-store"});
      if (!response.ok) throw Error("Build marker missing");
      return (await response.json()).id;
    },
    previous: async () => (await browser.storage.local.get(key))[key],
    remember: id => browser.storage.local.set({[key]:id}),
    reload: () => browser.runtime.reload(),
  });
  setInterval(() => poll().catch(() => {}), 2000);
}
