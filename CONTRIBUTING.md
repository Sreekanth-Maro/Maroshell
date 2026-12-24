# Contributing to MaroShell

Thanks for helping! Bug reports, features and pull requests are welcome.

## Dev setup (Windows; on macOS and Linux the same commands work except `build:rdp`)

```
git clone <your fork>
cd maroshell
npm install
npm start          # run from source
npm run dist       # build dist\MaroShell-Setup-<version>.exe
npm run build:rdp  # compile the RDP helper (tools/rdphost/RdpHost.cs) with Windows' built-in C# compiler
npm run icon       # regenerate build/icon.ico from renderer/logo.svg
```

Requires Node 20+ . On Linux the app runs with `npm start` and builds with `npm run dist:linux` (needs `python3`, `make`, `g++` so `node-pty` can compile; RDP needs FreeRDP installed). `npm run smoke -- <built executable>` is the end-to-end test the pipeline runs. Native modules (`node-pty`, `serialport`) ship Windows prebuilds, so no Visual Studio is needed.

- **Every release must have the macOS downloads too** (GitHub's macOS build machines are often unavailable, so they are built here): after the "Build & release" workflow has published `v<version>`, run `npm run release:mac`. It builds both zips, uploads them, rewrites and re-signs `SHA256SUMS.txt`, then downloads everything again and checks the signature and checksums (`--dry-run` uploads nothing, `--verify-only` just checks a release). It needs the release key (`$MARO_SIGNING_KEY` or `~/maroshell-update-signing.key`) and the GitHub CLI.
- macOS zips from any computer: `python tools/build-mac-zip.py` (needs `npm ci` first) -> `dist-local/mac/`.
- FreeRDP for macOS (so RDP works without Homebrew) has to be compiled on a Mac, once per CPU type: `bash tools/build-freerdp-mac.sh` -> `dist-local/freerdp-mac-<arm64|x64>.tar.gz`. Put that file in `dist-local/` on the computer that runs `build-mac-zip.py`, which then adds it to the zip for that CPU type.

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

## Releasing (maintainers)

Releases are automatic. Bump `"version"` in `package.json`, commit and push to `main`. The GitHub Actions workflow builds the installer and, if `v<version>` has no release yet, creates that tag and a GitHub Release with `MaroShell-Setup-<version>.exe` and `SHA256SUMS.txt`. A version containing `-` (for example `1.1.0-beta.1`) is published as a pre-release. Pushes that don't change the version only build.
