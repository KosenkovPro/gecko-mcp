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

## Gecko MCP v${version}

[Signed Firefox / LibreWolf extension · Подписанное расширение](${base}gecko-mcp.xpi)

**New in v0.4.1** · Select several open HTTPS sites in Alt+M and grant collection once for all connected MCP clients. Optional native port persistence. Fixed signed installer downloads.

**Новое в v0.4.1** · В Alt+M выберите несколько открытых HTTPS-сайтов и разрешите сбор всем подключённым клиентам MCP. Разрешение можно запомнить для порта Native Messaging. Исправлена загрузка подписанного установщика.

Install the signed XPI and update the local server from the ZIP above. In Alt+M choose your browser, enable **Reconnect on startup**, then optionally remember free Sketchfab GLB downloads. **Diagnostics** shows the local connection and permissions. Sign in to Sketchfab separately. Disconnect clears reconnect preferences.

Установите подписанное расширение и обновите сервер из архива выше. В Alt+M выберите браузер, включите **Подключаться при запуске** и при необходимости запомните разрешение Sketchfab · GLB. Проверьте раздел **Диагностика**. Для скачивания нужен вход на Sketchfab. Кнопка **Отключить** сбрасывает настройки автоподключения.

[Русская инструкция](https://github.com/KosenkovPro/gecko-mcp/blob/v${version}/README.ru.md) · [Security](https://github.com/KosenkovPro/gecko-mcp/blob/v${version}/SECURITY.md) · [SHA-256](${base}SHA256SUMS.txt)`);
