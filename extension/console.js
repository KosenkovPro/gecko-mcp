// The messages of the console of the page are kept, the agents of the command
// line read them. The file is put into the page only while an agent is
// connected to the browser.

(() => {
  if (window.__geckoMcpConsole) {
    // The messages are already kept in this page.
    return window.__geckoMcpConsole.slice(-100);
  }

  const messages = [];
  const limit = 100;

  window.__geckoMcpConsole = messages;

  /** The text of a message of the console. */
  const asText = (value) => {
    if (typeof value === "string") {
      return value;
    }
    try {
      return JSON.stringify(value);
    } catch (error) {
      return String(value);
    }
  };

  const restore = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const original = console[level].bind(console);
    const wrapper = (console[level] = (...args) => {
      try {
        messages.push({
          time: Date.now(),
          level,
          text: args.map(asText).join(" ").slice(0, 2000),
        });
        if (messages.length > limit) {
          messages.shift();
        }
      } catch (error) {
        // The message is lost, the page must not break because of it.
      }
      original(...args);
    });
    restore.push(() => {
      if (console[level] === wrapper) console[level] = original;
    });
  }
  setTimeout(() => {
    restore.forEach((fn) => fn());
    delete window.__geckoMcpConsole;
  }, 300000);
  return [];
})();
