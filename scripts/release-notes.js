const {version}=require("../package.json");
const base="https://github.com/KosenkovPro/gecko-mcp/releases/download/v"+version+"/";
const rows=[
 ["Windows 11","Intel / AMD x64","windows-x64","Start.cmd"],
 ["Windows 10","Intel / AMD x64","windows-x64","Start.cmd"],
 ["Ubuntu","Intel / AMD x64","linux-x64","./Start.sh"],
 ["Ubuntu","ARM64","linux-arm64","./Start.sh"],
 ["Arch Linux","Intel / AMD x64","linux-x64","./Start.sh"],
 ["macOS 13.5+","Intel","macos-x64","Start.command"],
 ["macOS 13.5+","Apple Silicon (M1, M2, M3, M4, M5…)","macos-arm64","Start.command"],
];
console.log(`## Download / Скачать

Choose your OS and processor. **Download one ZIP and extract it once.** Node.js and the OpenAI tunnel client are included.

Выберите свою систему и процессор. **Скачайте один ZIP и распакуйте его один раз.** Устанавливать Node.js отдельно не нужно.

| OS / Система | Processor / Процессор | Download / Скачать | Launcher / Запуск |
| --- | --- | --- | --- |
${rows.map(([os,cpu,target,start])=>"| "+os+" | "+cpu+" | [⬇ ZIP · "+target+"]("+base+"gecko-mcp-"+version+"-"+target+".zip) | "+start+" |").join("\n")}

**Mac:** Apple menu → About This Mac. Choose Apple Silicon for a chip starting with M. **Windows:** Settings → System → About → System type. Windows ARM and 32-bit Windows are not included.

## First use / Первый запуск

1. Open Firefox or LibreWolf 142+ and enter \`about:debugging#/runtime/this-firefox\`.
2. Click **Load Temporary Add-on** and select **gecko-mcp.zip** inside the extracted folder. Leave this inner ZIP intact. Repeat after restarting the browser.
3. Press **Alt+M**. Use **ChatGPT manual mode** on any plan. Copy the instructions into chat, paste back one JSON command and review it. No API key or launcher is needed.
4. For local Codex / Claude Code, run the launcher and choose **2**. For direct ChatGPT access choose **3**. This requires [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), a private tunnel, a runtime API key and workspace permission. A Pro subscription alone does not guarantee these.

**По-русски:** откройте файл **START-HERE.txt**. Временное расширение загружается из внутреннего архива **gecko-mcp.zip**. Для любого тарифа доступен ручной обмен командами. Для прямого подключения нужен доступ к туннелю OpenAI. Никому не передавайте ключи.

Unsigned portable packages. Use a separate profile. No automatic chat scraping. Review every action and any data you share. The live OpenAI connection requires your own credentials and was not tested here.

[Русская инструкция](https://github.com/KosenkovPro/gecko-mcp/blob/v${version}/README.ru.md) · [Security](https://github.com/KosenkovPro/gecko-mcp/blob/v${version}/SECURITY.md) · [SHA-256](${base}SHA256SUMS.txt) · [Extension only / Только расширение](${base}gecko-mcp.zip)`);
