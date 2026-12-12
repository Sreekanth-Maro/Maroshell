# Contributing to MaroShell

Thanks for helping! Bug reports, features and pull requests are welcome.

## Dev setup (Windows)

```
git clone <your fork>
cd maroshell
npm install
npm start          # run from source
npm run dist       # build dist\MaroShell-Setup-<version>.exe
npm run build:rdp  # compile the RDP helper (tools/rdphost/RdpHost.cs) with Windows' built-in C# compiler
npm run icon       # regenerate build/icon.ico from renderer/logo.svg
```

Requires Node 20+ . Native modules (`node-pty`, `serialport`) ship Windows prebuilds, so no Visual Studio is needed.

## Layout

- `main.js` — Electron main process: connections (SSH/Telnet/Local/WSL/Mosh/Serial/FTP/S3/VNC bridge), saved sessions, IPC.
- `preload.js` — the only bridge between UI and main (`window.api`). Keep it minimal; the renderer has no Node access.
- `tools/rdphost/RdpHost.cs` — RDP helper (C# 5, no SDK needed). Hosts Microsoft's RDP ActiveX control; talks JSON lines over stdin/stdout. `npm start` needs `build/rdphost.exe`, so run `npm run build:rdp` once.
- `renderer/` — UI (`index.html`, `app.js`, `style.css`). Tabs hold *workspaces*; a workspace is a tree of split *leaves*.

## Guidelines

- Keep the renderer sandboxed (`contextIsolation`, no `nodeIntegration`); never pass user text to a shell — use argument arrays.
- Never log or commit credentials. Don't add telemetry.
- Test against a real or mock server before opening a PR and say what you tested.
- By contributing you agree your work is released under the project license (MIT + Commons Clause, see `LICENSE`).
