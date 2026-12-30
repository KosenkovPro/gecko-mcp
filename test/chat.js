// Real browser input on a local stand-in for the chat composer. No account is used.
const { once } = require("node:events");
const http = require("node:http");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./launch");

async function check() {
  const site = http
    .createServer((req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!doctype html><title>Fixture</title><a id="action" href="https://gecko-mcp.invalid/?utm_source=chatgpt.com#tabs_list">List</a><textarea id="prompt-textarea" hidden></textarea><div aria-label="Ask ChatGPT" contenteditable="true" id="composer"></div>',
      );
    })
    .listen(0, "127.0.0.1");
  await once(site, "listening");
  const url = "http://127.0.0.1:" + site.address().port + "/c/local";
  const files = process.env.PACKAGED_SERVER
    ? require("fflate").unzipSync(
        require("node:fs").readFileSync(
          require("node:path").join(require("node:path").dirname(process.env.PACKAGED_SERVER), "gecko-mcp.zip"),
        ),
      )
    : require("../build")();
  files["chat.js"] = Buffer.from(files["chat.js"]);
  files["background.js"] = Buffer.from(
    'browser.tabs.create({url:browser.runtime.getURL("panel.html")});',
  );
  files["chat.js"] = Buffer.from(
    files["chat.js"] +
      `
    (async()=>{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const wait=async f=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,75));}throw Error("Timeout: "+ui("status").textContent)};
      check(isChatUrl("https://chatgpt.com/c/abc"),"conversation");
      for (const prefix of ["https://gecko-mcp.invalid.evil.example/", "https://gecko-mcp.invalid/?other=x", "https://gecko-mcp.invalid/?utm_source=chatgpt.com&extra=1"]) {
        let failed=false;
        try {chatCommand(prefix+"#tabs_list")}catch{failed=true}
        check(failed,"unexpected link accepted");
      }
      check(chatCommand("https://gecko-mcp.invalid/?utm_source=chatgpt.com#tabs_create?url=https%3A%2F%2Fexample.org%2F").args.url==="https://example.org/","attribution");
      check(!isChatUrl("https://chatgpt.com.evil.example/c/abc"),"origin");
      for(const path of ["evaluate","tabs_list?x=1","tabs_close?tabId=1&tabId=2","tabs_close?tabId=-1","tabs_create?url=file:///x","tabs_list?__proto__=x"]){
        let failed=false;
        try{chatCommand("https://gecko-mcp.invalid/#"+path)}catch{failed=true}
        check(failed,path);
      }
      check(chatCommand("https://gecko-mcp.invalid/#click?tabId=10&selector=%23submit").args.selector==="#submit","selector");
      const chat=await browser.tabs.create({url:"${url}"});
      while((await browser.tabs.get(chat.id)).status!=="complete"||(await browser.tabs.get(chat.id)).url!=="${url}")await new Promise(r=>setTimeout(r,100));
      // Replace only the chat origin predicate inside this disposable test copy.
      isChatUrl=value=>value==="${url}";
      ui("chat").click();
      await wait(()=>chatSession?.ready);
      ui("setupChat").click();
      await wait(()=>!chatSession.writing);
      const read=async func=>(await browser.scripting.executeScript({target:{tabId:chat.id},func}))[0].result;
      const draft=()=>read(()=>document.getElementById("composer").textContent);
      check((await draft()).includes("tabs_list"),"instructions: "+ui("status").textContent);
      ui("setupChat").click();
      await wait(()=>!chatSession.writing);
      check(ui("status").textContent.includes("preserved"),"draft overwrite");
      await read(()=>{document.getElementById("composer").textContent="";const a=document.querySelector("a");a.addEventListener("click",e=>e.preventDefault());a.click();});
      await new Promise(r=>setTimeout(r,150));
      check(!pending,"synthetic event accepted");
      await read(()=>document.title="Click now");
      await wait(()=>!ui("review").hidden);
      check(pending.tool==="tabs_list"&&ui("output").hidden,"approval gate");
      ui("allow").click();
      await wait(()=>!ui("output").hidden);
      check((await draft())==="","unexpected data transfer");
      ui("result").value="redacted";
      ui("insert").click();
      await wait(()=>!chatSession.writing);
      check((await draft()).includes("redacted"),"approved draft");
      await fromChat("https://gecko-mcp.invalid/#tabs_close?tabId="+chat.id);
      check(!pending,"control tab protection");
      await fromChat("[Open](https://gecko-mcp.invalid/#tabs_create?url=https%3A%2F%2Fexample.org)");
      check(pending?.tool==="tabs_create","missing navigation review");
      ui("reject").click();
      check(!pending&&ui("result").value==="Denied by user","denial");
      await read(()=>{document.getElementById("composer").textContent="";});
      await fromChat("https://gecko-mcp.invalid/#tabs_create?url="+encodeURIComponent("${url}new"));
      ui("allow").click();
      await wait(()=>!pending&&!chatSession.writing);
      check((await draft()).includes("created tab")&&!(await draft()).includes("127.0.0.1"),"automatic acknowledgement");
      await read(()=>history.pushState(null,"","/c/other"));
      await wait(()=>!chatSession);
      check(!paired&&!ui("result").value,"disconnect");
      location.hash="Passed";
    })().catch(e=>{location.hash=encodeURIComponent("Failed "+e.message);});
  `,
  );
  try {
    await launch(files, async (send) => {
      let clicked = false;
      for (let i = 0; i < 130; i++) {
        const { contexts } = await send("browsingContext.getTree");
        const evaluate = async (tab, expression) =>
          (
            await send("script.evaluate", {
              target: { context: tab.context },
              expression,
              awaitPromise: false,
            })
          ).result?.value;
        const panel = contexts.find((c) => c.url.startsWith("moz-extension:"));
        const chat = contexts.find((c) => c.url === url);
        if (panel) {
          const title = decodeURIComponent(new URL(panel.url).hash.slice(1));
          if (title === "Passed") {
            console.log(
              "ok chat link, composer, user gesture, review, redaction, denial and disconnect",
            );
            return;
          }
          if (title?.startsWith("Failed")) throw Error(title);
        }
        if (
          !clicked &&
          chat &&
          (await evaluate(chat, "document.title")) === "Click now"
        ) {
          await send("input.performActions", {
            context: chat.context,
            actions: [
              {
                type: "pointer",
                id: "mouse",
                parameters: { pointerType: "mouse" },
                actions: [
                  { type: "pointerMove", x: 17, y: 16, duration: 0 },
                  { type: "pointerDown", button: 0 },
                  { type: "pointerUp", button: 0 },
                ],
              },
            ],
          });
          clicked = true;
        }
        await delay(180);
      }
      assert.fail("Timed out. Clicked: " + clicked);
    });
  } finally {
    site.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
