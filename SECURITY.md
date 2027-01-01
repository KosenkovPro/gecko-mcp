# Security and privacy

Gecko MCP connects a trusted local MCP client to a browser profile. A page may contain misleading instructions. Treat page text, DOM labels, screenshots and console logs as untrusted data. Review the destination, selector and arguments before approving a call. A page can change after review. One click may submit a form, trigger a download or send a message.

## ChatGPT modes

Chat links bind to one existing conversation until navigation or disconnect. A trusted click on a local action link or a drop into the sidebar proposes a command. The displayed link label can be misleading. Review the decoded action before approving. Never include secrets in a command URL. The extension does not scan answers or press Send. Inserting a draft exposes it to the site immediately, even before sending. Only fixed success notices and a new tab ID can be inserted automatically. Page data requires a separate click. The extension blocks targeting the linked tab by ID.

Manual mode runs locally. It accepts a single validated command per review. Page data can contain private information or prompt injection. Select only the data you intend to share. Disconnect to clear the result.

Tunnel mode connects an OpenAI-hosted endpoint to the local stdio server. Use a private, single-user tunnel. The local server cannot distinguish users of a shared tunnel. Never publish your browser connection to an organization. Tool responses are transmitted through OpenAI. The launcher passes the runtime key to the tunnel client through its process environment. Never supply an admin key. Use a separate profile, keep the launcher private and stop the process after use.

## Optional native pairing

The user-level Native Messaging registration points to the local Node executable and gecko-mcp-native.js. Keep both in a trusted, stable location. Only gecko-mcp@kosenkov.pro is listed in allowed_extensions. The helper accepts a fixed profile port and challenge, generates its own nonce and returns session-specific proofs. The key stays in the user profile. Explicit manual pairing remains available without the nativeMessaging permission. Do not register the helper from writable shared folders.

## Boundaries

- The Node process listens only on 127.0.0.1. The default port is 8977. The WebSocket handshake checks Host and extension Origin. Both sides prove knowledge of a 256-bit pairing key with HMAC-SHA256 and fresh nonces. The local WebSocket is unencrypted. This assumes a trusted machine and OS account. A process with access to the key or browser profile is outside the threat model.
- Only one extension session and one outstanding request are accepted per server. The server validates tool names and schemas. Each request expires after 120 seconds. Cancellation cannot undo an action already started. Restart the server to clear queued prompts.
- The extension needs broad host permissions for scripting, screenshots and request metadata. It checks the paired window and page URL on targeted calls. It ignores private tabs. Use a dedicated profile with no sensitive accounts. No password entry through the fill tool. Pages may still display secrets.
- The background page owns the authenticated MCP connection. Closing the sidebar does not disconnect it. The ON badge indicates an active connection and ! denotes a pending review. Use Disconnect or close the paired window to revoke access. With explicit opt-in, the extension remembers a native port and reconnects at startup to the first non-private normal window. Disconnect clears this choice and the persistent GLB grant. Closing the window ends the current session but retains startup preferences. Secondary clients with the same profile key can relay authenticated download_model calls only. A session or remembered permission allows download_model to save free Sketchfab GLBs without per-file approval. The separate download policy can also exempt matching direct files from review. The browser extension keeps no persistent copy of the key. Request metadata is kept in memory while connected. The opt-in console hook runs in page context for up to five minutes or until navigation. Disconnecting stops agent access. Reload the page to end the hook immediately.
- Approved tool results and queued prompts are passed to the local MCP client. The extension includes no analytics. Your client may log results or send them to a remote model. File uploads pass directly from the picker to the site. Download URLs may redirect.
- To rotate a key, disconnect, stop the server, remove your private pairing.key file and run `node server.js --pair` again. Separate instances can use distinct ports and distinct 64-character lowercase hex keys via `GECKO_MCP_KEY`. The --pair command always displays the file key.

For security reports, use private vulnerability reporting on GitHub if enabled. Keep keys, profile data and page contents out of public issues.

Automatic direct downloads are restricted to the tab's HTTPS origin. Grants apply to the paired MCP client, never to chat commands. The extension stores remembered origins in storage.local until reset. Connection-wide and temporary site grants expire at disconnect. Fetch uses no credentials or redirects. Only supported file suffixes with matching headers and magic bytes are saved under generated names. These checks do not prove a file is harmless. Files are never launched by Gecko MCP. Review files before opening them. The 100 MiB limit is per file. Repeated downloads consume disk space.

On standard local ports the server registers the helper automatically after binding. Set GECKO_MCP_NATIVE=0 to skip registration. Windows uses the installed .NET Framework compiler to create a per-user launcher with fixed Node and script paths. Linux and macOS use a shell launcher. Sandboxed browsers may restrict native messaging. Updating the XPI alone does not update the local server.

Opening the sidebar requests the public update manifest from raw.githubusercontent.com without cookies or a referrer. GitHub receives the network request, including the IP address. No tab contents, keys or installed version are sent with the check. The Update button accepts only a newer version at the fixed release path, checks SHA-256 before saving and never executes the file. The digest checks consistency with the feed. The browser verifies the Mozilla signature during installation.

During local discovery the server includes a language code in its challenge to extension clients. The native helper also supports a language-only request without reading pairing keys. Language and last successful standard port are local preferences. Neither grants access or saves session permissions. Translations are bundled offline.
