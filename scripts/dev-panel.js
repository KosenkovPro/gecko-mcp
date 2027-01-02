// Replaces the public release updater only in unpacked DEV builds.
(async () => {
  const key = "geckoDevAutoReload";
  document.getElementById("updateAction").hidden = true;
  const status = document.getElementById("updateMessage");
  status.textContent = "DEV · __BUILD__";
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.disabled = true;
  const text = document.createElement("span");
  function translate() {
    text.textContent = language().startsWith("ru")
      ? "Автоматически подключать новые локальные DEV-сборки"
      : "Automatically load new local DEV builds";
  }
  translate();
  document.addEventListener("localechange", translate);
  label.append(box, text);
  document.getElementById("extensionUpdates").before(label);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[key]) box.checked = changes[key].newValue !== false;
  });
  box.checked = (await browser.storage.local.get(key))[key] !== false;
  box.disabled = false;
  box.onchange = async () => {
    box.disabled = true;
    try {
      await browser.storage.local.set({[key]:box.checked});
    } catch {
      box.checked = !box.checked;
      status.textContent = "DEV · Storage error";
    } finally { box.disabled = false; }
  };
})();
