# gecko-mcp
Open-source MCP server and browser extension for Firefox and LibreWolf. Give AI agents control over your browser with local-first automation, privacy and user-controlled permissions.

[Инструкция на русском](README.ru.md) · [Security and privacy](SECURITY.md)

Gecko MCP pairs one desktop browser window with a local stdio MCP client. The sidebar asks for approval by default. Use a separate browsing profile for testing.

**Sketchfab.** Press Alt+M to open Gecko MCP. In the Sketchfab · GLB section, optionally allow free GLB downloads for this MCP session. Sign in at Sketchfab and connect your MCP client. You may close the sidebar after pairing. No extra key is needed. The experimental `download_model` tool accepts a public Sketchfab model page URL and checks the GLB header and final file size (default limit 500 MiB). Disconnect clears the option.

**Updates.** Install the signed XPI from Releases via about:addons. Browser-managed automatic updates still use the [GitHub feed](https://raw.githubusercontent.com/KosenkovPro/gecko-mcp/extension-updates/updates.json). Starting with v0.3.5, opening the sidebar also checks the feed. **Check** refreshes the status. When a newer version is available, **Update** downloads the XPI, verifies its SHA-256 and reveals it in Downloads. Drag it into the target browser and confirm installation, or use about:addons → gear → Install Add-on From File. The browser verifies the signature. The local server must be updated separately. Run node test/panel-updates.js for the live sidebar download test in a disposable browser profile.

**Release maintainers.** Store Mozilla API credentials as Actions secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. Run **Prepare signed extension update** on main for a new version. It submits the extension to Mozilla as unlisted and prepares a draft. If approval exceeds the timeout, download the signed XPI from the developer dashboard, run `node scripts/updates.js path/to/signed.xpi` and attach the resulting XPI and JSON manually. Publish a stable release after checking both assets. **Publish extension feed** verifies the release files and advances the extension-updates branch. Releases without an XPI leave the existing channel intact. The browser verifies the Mozilla signature at installation.

## Page access and downloads

Open **Alt+M → Page access**. Choose an exact origin or **All sites** for the paired window. Grant text and structure, screenshots or navigation separately. The optional tab list requires All sites. These permissions apply to every paired client and normally clear on disconnect.

To restore global permissions after a browser or MCP server restart, enable **Reconnect on startup** with the native helper. In **Page access → All sites**, select permissions and enable **Restore selected permissions for all sites on reconnect**. Changes are saved in this profile. Individual sites remain session-only. Use **Disconnect** to forget the saved permissions and stop automatic reconnection.

Use snapshot hrefs with navigate for visible same-origin links. Buttons, arbitrary clicks, form changes and other actions still require approval. Links can trigger side effects and redirects.

**File size limit** applies to Sketchfab and checked direct HTTPS downloads. Choose 100 or 500 MiB, 1 or 5 GiB, a custom MiB value or Unlimited. The profile stores the choice for future transfers. A temporary file and the final copy may require twice the free space. Browser quota and the GLB 2.0 length field still apply. Save As is handled separately by the browser. The sidebar shows progress, speed, an estimate when possible and a cancel button. One transfer can run alongside queued commands. Idle transfers stop after two minutes. The server allows up to 24 hours for a transfer, subject to client timeouts.

## Reconnect after restart

After quick connect, select **Reconnect on startup**. Optionally remember free Sketchfab GLB permission for this browser. The extension reconnects the first normal window on the same port, retries after a server restart and skips private windows. **Disconnect** clears both choices. Use **Diagnostics** to check the helper, bridge, pairing and GLB permission. Sketchfab sign-in is separate and may expire.

Other MCP clients on the same machine with the same profile key can use `download_model` through the first server. To invoke it from a chat without a registered tool, use `node download-model.js Firefox "MODEL_URL" --wait` or substitute LibreWolf. This waits up to 90 seconds for pairing and does not retry a dispatched download.

## Download and use

Choose **Language** at the top of the sidebar. System mode uses the OS locale reported by the v0.3.6 local server or an already authorized native helper. Unknown or unsupported locales fall back to English. A manual selection persists in the browser profile. Command names and diagnostic messages may remain in English.

Start your configured MCP client, open **Alt+M** and select your browser. If no server appears, choose **Retry**. A star marks the last successful profile. The panel can close after connection. Reopen it for approvals. Manual pairing and ChatGPT are separate expandable sections.

Choose your operating system in [Releases](https://github.com/KosenkovPro/gecko-mcp/releases/latest). Extract once and open [START-HERE.txt](START-HERE.txt). The portable archives include Node and the official OpenAI tunnel client. No npm installation is needed for them.

**ChatGPT links (experimental, no tunnel).** Open an existing conversation at chatgpt.com and press Alt+M. Choose **Link current ChatGPT conversation → Insert instructions in ChatGPT**. Review and send the draft. Click a suggested Gecko MCP link or drag its URL into the sidebar. Inspect the actual tool, tab and arguments before allowing it. Short acknowledgements can fill an empty draft. For page data, redact the result and choose **Insert reviewed result in ChatGPT**. You send each message. Screenshots remain local in this mode. Changing conversations disconnects the session.

This feature requires no API key or plan-specific MCP access. ChatGPT may suppress links or change its editor. If necessary, drag a selected command into the panel or use manual mode. See [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/).

**Any chat plan, including ChatGPT Pro.** Choose **ChatGPT manual mode** in the sidebar. Copy its instructions into your chat, paste one JSON command back and approve or reject the action. Inspect the response before sharing it. This mode works without an API account or background service. It does not automatically exchange messages with ChatGPT.

**Direct ChatGPT access.** In the launcher choose option 3. You need [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), a private tunnel associated with your ChatGPT workspace, a runtime API key with tunnel access, and permission to add a custom MCP server. Keep the launcher open, pair the sidebar, then select **Plugins → Add custom MCP server → Tunnel** and install the plugin privately. Never grant a team access to a personal browser session. Subscription names alone do not guarantee access. Stop other Gecko MCP clients before switching.

## Quick start from source

Use Node.js 22.15+ and desktop Firefox or LibreWolf 142+. From the repository root run

```sh
npm ci
```

Use separate server entries for each browser. The default port is 8977 for LibreWolf. Set GECKO_MCP_PORT=8978 for Firefox. The server creates missing keys locally. For manual pairing only, use node server.js --pair with the matching environment. Keep keys out of chat and Git.

1. Choose one MCP client below. Let the client start the server. No separate daemon is needed.
2. In your browser open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `extension/manifest.json`. [Temporary installations](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) last until browser restart.
3. Click the extension button or press **Alt+M**. Choose **Firefox** or **LibreWolf** and approve Native Messaging on first use. The **ON** badge indicates a background connection. Open the sidebar with **Alt+M** when the badge shows **!**. A pending action expires after 120 seconds. Use **Disconnect** or close the paired browser window to end access. Chat link and manual modes still need the panel.
4. Ask the agent to list your tabs, open https://example.org and read its heading. Review each request and choose **Allow once** or **Deny**. Select **Disconnect** when finished.

### [Codex](https://developers.openai.com/codex/mcp/)

Add this table to `~/.codex/config.toml`, adjusting the absolute path. Restart the client.

```toml
[mcp_servers.gecko]
command = "node"
args = ["D:/Projects/GitHub/KosenkovPro/gecko-mcp/server.js"]
tool_timeout_sec = 150
```

### [Claude Code](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --transport stdio gecko -- node "/absolute/path/to/gecko-mcp/server.js"
```

The browser's WebSocket port is private to this extension. It is not a remote MCP endpoint. The [ChatGPT integration](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) connects to stdio through the tunnel client. Never forward port 8977.

## Tools

| Area | Tools | Scope |
| --- | --- | --- |
| Tabs | `tabs_list`, `tabs_create`, `tabs_activate`, `tabs_close`, `navigate`, `history` | HTTP(S) tabs in the paired window. History supports back, forward and reload. |
| Reading | `read_page`, `snapshot`, `wait_for`, `screenshot` | Paginated text, DOM roles and labels, visible element wait and PNG capture. |
| Interaction | `click`, `fill`, `press_key`, `scroll`, `select_option`, `dialog` | Top-level CSS selectors. Inspect and dismiss HTML dialogs. |
| Files | `upload_file`, `download` | Pick one file up to 5 MiB in the sidebar. Direct downloads require an initial same-origin URL and normally request Save As. See download permissions below. |
| Diagnostics | `console_logs`, `network_requests` | First console call starts a five-minute capture. Later calls read up to 100 entries. Request metadata includes origins, methods, types and status codes. |

The sidebar can queue text for the MCP prompt `browser_task`. A client must retrieve it explicitly. There is no built-in LLM, voice recorder or arbitrary JavaScript tool. Keyboard events are synthetic. Sites may ignore them. The DOM snapshot approximates accessible names and roles. It does not expose the native accessibility tree. Browser chrome, private windows, OS dialogs, native JavaScript prompts, protected pages, cross-frame selectors and closed shadow roots are outside the scope of this build.

## Development

Run `npm run package` to build the portable archives. The build downloads SHA-256 pinned binaries from Node.js and OpenAI using curl and extracts the Unix runtimes with tar. Run `node launcher.js --check` inside a portable bundle to validate offline tunnel profile creation.

- `npm test` exercises the server over stdio and WebSocket.
- `npm run test:browser` runs a local HTML fixture in a temporary headless profile. Set `BROWSER_BIN` to an absolute executable path to choose the browser. The default is Firefox on Windows. The test injects automatic approval into a temporary copy of the panel opened as a tab. Manual toolbar and OS interactions require separate checks.
- `npm run build` creates the unsigned extension archive `dist/v<version>/gecko-mcp.zip`. Only extension files are included. For development, load `extension/manifest.json` so the browser does not lock the build output.

## Origin and license

Adapted from [KosenkovPro/librewolf-source at 2ec29b4](https://github.com/KosenkovPro/librewolf-source/tree/2ec29b4), specifically the MCP server and LibreWolf MCP Console. Distributed under [MPL 2.0](LICENSE).

## Multiple MCP clients

Start server.js in each trusted client with the same profile key and port. The first process owns the paired window. Other clients discover its tools and share that window, including authenticated tabs. Use separate tab IDs for independent tasks. Extension approvals still apply. The browser_task prompt queue belongs to the owner.

Ordinary commands run one at a time in arrival order with a 30-second queue timeout and 120-second execution timeout. Up to seven relay calls can coexist alongside the browser. Cancellation is scoped to the caller. Disconnection drops queued work without replay. Check the browser before retrying an interrupted action.

Update server.js, bridge.js and model-relay.js together. Once the updated owner starts, reconnect secondary MCP clients to refresh tools/list. Existing model-only owners expose only download_model. The standalone downloader still uses that protocol.

## Quick connect and download permissions

The local server registers the helper for your account on startup at ports 8977 and 8978. Use a permanent folder. Restart the server after moving it. Set GECKO_MCP_NATIVE=0 to skip registration. Start the local MCP client, then choose Firefox (8978) or LibreWolf (8977) in Alt+M and approve Native Messaging on first use. Manual pairing remains available.

Direct downloads require review by default. From a review, grant the exact HTTPS origin access for this connection or save it locally. The Downloads section also offers all sites for this connection and a reset button. Automatic downloads accept only PNG, JPEG, WebP and GLB without cookies or redirects. Other files use manual approval and Save As. Sketchfab has a separate session option.

## Collection in 0.4.0

Update the port owner, relay clients and signed extension together. Check get_status and get_capabilities before using the [collection API with JSON examples](COLLECTION.ru.md). The local build is an unsigned development package. In Alt+M, review the exact HTTPS action and choose once, tab, site for this session, or remembered site with native pairing. Revoke rules in Page access. All MCP clients on the same connection share these grants.

Use load_all with a visible button selector, exact expectedLabel and itemSelector. Poll get_job_status and page through get_job_result. Stop for verification. Keep the original list open and use tabs_create with sourceTabId and background enabled for visible same-origin details. Exports are relative to the browser download folder. For the Firefox order-register workflow see [collection instructions](COLLECTION.ru.md).

## Local extension development

Run `npm run dev:update -- Firefox --prepare` and load `dist/dev-Firefox/manifest.json` as a temporary add-on via about:debugging. Enable native startup reconnect in the sidebar. After edits run `npm test` and `npm run dev:update -- Firefox`. Check the loaded and prepared IDs with `npm run dev:update -- Firefox --status`. Replace Firefox with LibreWolf for the other profile. Only unpacked DEV builds observe the local marker. Save in-memory work before reloading. Reinstall after restarting the browser or changing the manifest. See SECURITY.md.

For manual installation, run Prepare signed extension update with manual_only enabled on main for a new version. Extract the signed XPI from the Actions artifact and install from file in about:addons. No release or feed is created. Artifacts on public repos are not private.
