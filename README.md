<p align="center"><img src="renderer/logo.svg" width="96" alt="MaroShell logo"></p>
<h1 align="center">MaroShell</h1>
<p align="center">A very dark, tabbed, multi-protocol terminal and file-transfer client for Windows and Linux —<br>SSH · SFTP · Telnet · Mosh · RDP · VNC · FTP/FTPS · S3 · Serial · WSL (Windows) · local shell.</p>

![MaroShell screenshot](docs/screenshot.png)

## Features

| | |
|---|---|
| **Sessions** | Saved sessions in folders, quick-connect filter, duplicate / import / export, **passwords and key passphrases saved encrypted (optionally with your own encryption password, asked once)**, live online/offline dot on every session |
| **SSH** | Password, private key (+ passphrase) or OpenSSH agent login · **jump hosts / bastions (chainable)** · **auto-reconnect** · keep-alive · startup command · local port forwarding · host-key verification (trust on first use, changed keys refused) |
| **Terminal** | Built-in **colour highlighting** of output (IPs, MACs, dates, errors, warnings, OK/UP…) with the MaroShell dark palette, always on; leaves text the server already coloured and full-screen programs alone |
| **Records** | **Session logging** to timestamped text files (`Documents\MaroShell Logs`), per session or on demand |
| **Remote monitoring** | Live bar under every SSH terminal: host name, CPU % + graph, RAM, network up/down, uptime, user, disk usage per mount (Linux and Windows servers, read-only, nothing installed on the server; Windows shows every drive C:, D:, E: ...). Also for **RDP** (via WMI/WinRM with the saved RDP account). Toggle with the **Monitor** button |
| **SFTP** | Side panel in every SSH tab: **follows the terminal's current folder** (checkbox, Linux servers), browse, upload/download files and folders, drag-and-drop from Explorer, rename, delete, new folder |
| **MaroText editor** | Built-in editor (Monaco, the VS Code engine). **Double-click a file** in the SFTP / FTP / S3 browser and it opens in the MaroText window (like MobaTextEditor: one window, a tab per file); edit it and **Ctrl+S saves it straight back to the server** (permissions and owner stay as they were; a change made by someone else in the meantime is detected before overwriting). Also opens files from this computer (`Open`, or drag a file onto the editor). File tabs, syntax highlighting for 80+ languages, find and replace, go to line, multi-cursor, minimap, word wrap, encodings (UTF-8, UTF-16, Windows-1252, Latin-1) and line endings (LF / CRLF) shown and switchable in the status bar, Save As (this computer or any connected server), unsaved-changes protection, dark and light theme |
| **Other protocols** | Telnet · Mosh (through WSL) · **RDP in a tab** (Microsoft's own RDP engine, so NLA, clipboard, audio and dynamic resolution work) · VNC (built-in, with clipboard) · FTP / explicit FTPS · Amazon S3 and S3-compatible (MinIO, Wasabi, R2…) · Serial (COM) · WSL · local PowerShell |
| **Workspace** | Tabs, **split panes** (mix any session types, draggable dividers), **MultiExec** (type once, send to all), **macros** (record / edit / replay with `{{sleep:ms}}`), find in scrollback, font zoom |
| **Copy / paste** | Select to copy, right-click to paste, `Ctrl+Shift+C/V`, `Shift+Insert`; **Clear** screen with the toolbar button or `Ctrl+Shift+K`; VNC clipboard syncs both ways |
| **Look** | OLED-black default (MaroShell Black) with neon accents and a custom title bar · **Settings → Appearance**: 7 themes (MaroShell Black, Midnight Black, Graphite Night, Deep Ocean, Ember Dusk, Evergreen, Violet Dusk), each with 4 terminal colour schemes, applied live |

### Shortcuts

`Ctrl+N` new session · `Ctrl+T` local shell (inside a terminal use `Ctrl+Shift+N` / `Ctrl+Shift+T` / `Ctrl+Shift+W`, plain Ctrl+N/T/W go to the remote program) · `Ctrl+Shift+D` split right · `Ctrl+Shift+E` split down · `Ctrl+W` close pane (outside a terminal) · `Ctrl+Tab` next tab · `Ctrl+Shift+F` find · `Ctrl +/-` font size

## Install

Every release on the [Releases page](https://github.com/Sreekanth-Maro/Maroshell/releases) has all of these, plus one `SHA256SUMS.txt`:

| Platform | File | How |
|---|---|---|
| **Windows 10/11** (64-bit) | `MaroShell-Setup-<version>.exe` | Run it (no admin rights needed). The installer is **not code-signed**, so SmartScreen may warn: choose *More info → Run anyway*. Uninstalling keeps your sessions. |
| **Linux** (any distro, 64-bit) | `MaroShell-<version>-linux-x64.AppImage` | `chmod +x MaroShell-*.AppImage && ./MaroShell-*.AppImage`. No install needed, and it can update itself in one click. |
| **Debian / Ubuntu** | `MaroShell-<version>-linux-x64.deb` | `sudo apt install ./MaroShell-*-linux-x64.deb`. Updates itself too, asking for your password. |

**Linux extras (all optional):** RDP works out of the box because both Linux downloads include their own FreeRDP (a system FreeRDP is used only if the bundled one is missing). `mosh` is needed for Mosh sessions, `gnome-keyring` or KWallet so saved passwords are encrypted, and your user must be in the `dialout` group for serial ports. The Linux builds need glibc 2.39 or newer (Ubuntu 24.04+, Debian 13+, Fedora 40+).

**All versions:** every released version is listed at [github.com/Sreekanth-Maro/Maroshell/tags](https://github.com/Sreekanth-Maro/Maroshell/tags). To get the installer for a version, open it from there (or from the Releases page) and download `MaroShell-Setup-<version>.exe` under *Assets*. The *Source code* archives are not the installer.

## Build from source

```
npm install
npm start        # run
npm run dist        # Windows: dist\MaroShell-Setup-<version>.exe
npm run dist:linux  # Linux: dist/MaroShell-<version>-linux-x64.AppImage and .deb
npm run smoke -- <path to the built executable>   # end-to-end check of a build
```

Node 20+. Windows builds need Windows (the RDP helper is C#); Linux builds need a Linux machine with `python3`, `make` and `g++` (for `node-pty`). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Where your data lives

`%APPDATA%\maroshell\` on Windows, `~/.config/maroshell/` on Linux — `sessions.json` (secrets encrypted with Windows' per-user protection, or the desktop keyring on Linux), `known_hosts.json`. Details and caveats in [SECURITY.md](SECURITY.md).

## Monitoring RDP hosts

The bar for RDP reads the remote Windows machine over WMI/WinRM with the saved RDP account, not over the remote-desktop connection itself:
- The account must be an **administrator** on the target, and the target must be reachable on WinRM (TCP 5985) or DCOM (TCP 135). Windows servers usually allow WinRM already.
- If the target is not in your domain, Windows requires it to be listed in your PC's WinRM *TrustedHosts* (run once in an administrator PowerShell: `winrm set winrm/config/client '@{TrustedHosts="<host>"}'`) or DCOM must be reachable. MaroShell never changes this setting itself; the bar tells you when it is the problem.

## Known limitations

- **X11 forwarding / built-in X server** is not included (WSL GUI apps work through WSLg).
- **Mosh** needs `mosh` installed: inside your WSL distribution on Windows, on the machine itself on Linux.
- **RDP** uses Windows' built-in RDP client control (`mstscax.dll`) hosted by a small helper, `rdphost.exe`, which is drawn as a borderless window over the tab. It is hidden automatically while a menu or dialog is open. Inside it, use Windows' own shortcuts (e.g. `Ctrl+Alt+End` for Ctrl+Alt+Del).
- S3: folders cannot be renamed; deleting a whole bucket is intentionally unsupported.
- **Linux differences:** RDP runs in FreeRDP (Microsoft's RDP control only exists on Windows) and its window is embedded in the tab when you are logged in to an X11 session (on Ubuntu choose "Ubuntu on Xorg" on the login screen). On a Wayland session it opens in its own window instead; `MARO_FORCE_X11=1` forces XWayland to try the embed there. *Monitoring an RDP host* needs the Windows version (it uses PowerShell); SSH hosts, including Windows servers over SSH, are monitored on both. *WSL sessions* are Windows-only. Without a keyring, saved passwords are stored unprotected and the session dialog says so.
- Not covered by the automated tests: a full RDP desktop session on a real Windows host, real AWS S3, the native close prompt for unsaved files, and a real Ubuntu desktop session (see Testing).

## Testing

`npm test` runs the unit tests (editor text codec, session import, platform helpers, update download and checksum check). CI runs them on Windows and Linux before every release, then smoke-tests the packaged app.

The deeper end-to-end suites are in `tools/qa/`. They drive the real packaged app over the Chrome DevTools protocol against SSH (with a jump host), FTP, S3, Telnet and VNC servers started in Docker, and cover sign-in methods, tunnels, auto-reconnect, host keys, terminal features, file browsing, monitoring, serial (Linux), damaged data files and 600 saved sessions. Run them with a scratch profile (`--user-data-dir`), never your real one. Release 2.6.1 passed about 400 checks per platform on Windows and Linux.

## License

**Free to download and use — personal, business, commercial or not — but you may not sell it.**

MaroShell is © MaroConnect and released under the [MIT License with the Commons Clause](LICENSE). You can use, copy, modify and share it freely, including inside a company. You cannot sell it, or sell a product or service (hosting, paid support or consulting included) whose value comes mainly from MaroShell.

This makes MaroShell *source-available* rather than "open source" in the Open Source Initiative's strict sense, because the OSI definition does not allow restrictions on selling.

Third-party components keep their own licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Not affiliated with Mobatek / MobaXterm.

## Update notice

On start, MaroShell makes one request to the GitHub Releases API to see whether a newer stable version exists, and shows a **⬆ Update** badge if so (and in **Settings → Check for updates…**). Clicking *Update now* (after you confirm) downloads that release's installer (on Linux, the AppImage), **verifies it against the SHA-256 checksum published in the same release**, installs it and restarts MaroShell. On Linux a `.deb` install updates through the system's password prompt (`pkexec`); if a copy cannot update itself, the dialog says why and links to the download. Nothing is installed without your click, and no data about you is sent. If you prefer to install manually, use the Releases page instead. To turn the check off, run `localStorage.setItem('noUpdateCheck','1')` in the developer console (Ctrl+Shift+I), or block `api.github.com`.
