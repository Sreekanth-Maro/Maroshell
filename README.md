<p align="center"><img src="renderer/logo.svg" width="96" alt="MaroShell logo"></p>
<h1 align="center">MaroShell</h1>
<p align="center">A very dark, tabbed, multi-protocol terminal and file-transfer client for Windows, Linux and macOS —<br>SSH · SFTP · Telnet · Mosh · RDP · VNC · FTP/FTPS · S3 · Serial · WSL (Windows) · local shell.</p>

![MaroShell screenshot](docs/screenshot.png)

## Features

| | |
|---|---|
| **Sessions** | Saved sessions in folders, quick-connect filter, duplicate / import / export, **import from your OpenSSH config, PuTTY and MobaXterm**, **passwords and key passphrases saved encrypted**, with an optional **encryption password of your own** (see below), live online/offline dot on every session |
| **SSH** | Password, private key (+ passphrase) or OpenSSH agent login · **jump hosts / bastions (chainable)** · **auto-reconnect** · keep-alive · startup command · **local, remote and SOCKS5 port forwards** · **SSH agent forwarding** · **built-in SSH key generator** (with one-click install on a server) · X11 forwarding · host-key verification (you confirm a new server's fingerprint, changed keys refused) |
| **Terminal** | Built-in **colour highlighting** of output (IPs, MACs, dates, errors, warnings, OK/UP…) with the MaroShell dark palette, always on; leaves text the server already coloured and full-screen programs alone |
| **Records** | **Session logging** to timestamped text files (`Documents\MaroShell Logs`), per session or on demand |
| **Remote monitoring** | Live stats on **one line in the bottom status bar** (no row of their own, so the session keeps the whole screen) for the active SSH or RDP tab: host name, CPU % + graph, RAM, network up/down, uptime, user, disk usage per mount (Linux and Windows servers, read-only, nothing installed on the server; Windows shows every drive C:, D:, E: ...). Also for **RDP** (via WMI/WinRM with the saved RDP account). Toggle with the **Monitor** button |
| **SFTP** | Side panel in every SSH tab: **follows the terminal's current folder** (checkbox, Linux servers), browse, upload/download files and folders, drag-and-drop from Explorer, rename, delete, new folder · transfers run **in the background with a progress bar, speed, time left, a queue and a Cancel button** (SFTP, FTP and S3) |
| **MaroText editor** | Built-in editor (Monaco, the VS Code engine). **Double-click a file** in the SFTP / FTP / S3 browser and it opens in the MaroText window (like MobaTextEditor: one window, a tab per file); edit it and **Ctrl+S saves it straight back to the server** (permissions and owner stay as they were; a change made by someone else in the meantime is detected before overwriting). Also opens files from this computer (`Open`, or drag a file onto the editor). File tabs, syntax highlighting for 80+ languages, find and replace, go to line, multi-cursor, minimap, word wrap, encodings (UTF-8, UTF-16, Windows-1252, Latin-1) and line endings (LF / CRLF) shown and switchable in the status bar, Save As (this computer or any connected server), unsaved-changes protection, dark and light theme |
| **Other protocols** | Telnet · Mosh (through WSL) · **RDP in a tab** (Microsoft's own RDP engine, so NLA, clipboard, audio and dynamic resolution work) · VNC (built-in, with clipboard) · FTP / explicit FTPS · Amazon S3 and S3-compatible (MinIO, Wasabi, R2…) · Serial (COM) · WSL · local PowerShell |
| **Workspace** | Tabs, **split panes** (mix any session types, draggable dividers), **MultiExec** (type once, send to all), **macros** (record / edit / replay with `{{sleep:ms}}`), find in scrollback, font zoom |
| **Copy / paste** | Select to copy, right-click to paste, `Ctrl+Shift+C/V`, `Shift+Insert`; **Clear** screen with the toolbar button or `Ctrl+Shift+K`; **VNC clipboard syncs both ways automatically** (copy on one side, paste on the other; no echo loops) |
| **Look** | OLED-black default (**MaroShell Black**) with neon accents and a custom title bar · **Settings → Appearance…**: 7 themes, each with 4 terminal colour schemes, applied live (see [Themes](#themes)) |
| **Security** | Saved secrets are always encrypted at rest (Windows DPAPI / Linux keyring), plus an optional **encryption password** asked once per start (see [Encryption password](#encryption-password-for-saved-passwords)) · SHA-256-verified updates · host-key checking |

### Shortcuts

**macOS:** `⌘N` new session · `⌘T` local shell · `⌘W` close pane · `⌘D` split right, `⌘⇧D` split down · `⌘F` find · `⌘K` clear · `⌘+` / `⌘-` font size · `⌘C` / `⌘V` copy / paste · `⌃Tab` next tab. `Ctrl+C` and every other `Ctrl` key always go to the remote program (⌘ is the app's key, so no Shift is needed). macOS is the only platform where the Local terminal starts a login shell (like Terminal.app), so Homebrew tools are on the PATH.

**Windows and Linux:**

`Ctrl+N` new session · `Ctrl+T` local shell (inside a terminal use `Ctrl+Shift+N` / `Ctrl+Shift+T` / `Ctrl+Shift+W`, plain Ctrl+N/T/W go to the remote program) · `Ctrl+Shift+D` split right · `Ctrl+Shift+E` split down · `Ctrl+W` close pane (outside a terminal) · `Ctrl+Tab` next tab · `Ctrl+Shift+F` find · `Ctrl +/-` font size

## Install

Every release on the [Releases page](https://github.com/Sreekanth-Maro/Maroshell/releases) has all of these, plus one `SHA256SUMS.txt`:

| Platform | File | How |
|---|---|---|
| **Windows 10/11** (64-bit) | `MaroShell-Setup-<version>.exe` | Run it (no admin rights needed). The installer is **not code-signed**, so SmartScreen may warn: choose *More info → Run anyway*. Uninstalling keeps your sessions. |
| **Linux** (any distro, 64-bit) | `MaroShell-<version>-linux-x64.AppImage` | `chmod +x MaroShell-*.AppImage && ./MaroShell-*.AppImage`. No install needed, and it can update itself in one click. |
| **Debian / Ubuntu** | `MaroShell-<version>-linux-x64.deb` | `sudo apt install ./MaroShell-*-linux-x64.deb`. Updates itself too, asking for your password. |
| **macOS** 13+ | `MaroShell-<version>-mac-arm64.zip` (Apple Silicon: M1 and later) or `MaroShell-<version>-mac-x64.zip` (Intel) | Unzip, then in Terminal run `bash open-maroshell.command` in that folder. **RDP is built in** (Apple Silicon download). The app is **not notarized by Apple**, so macOS shows security warnings and asks for your Mac password for the Keychain: follow **[macOS, step by step](#macos-step-by-step)**. After that it **updates itself with one click**, like the Windows and Linux versions. |

**Linux extras (all optional):** RDP works out of the box because both Linux downloads include their own FreeRDP (a system FreeRDP is used only if the bundled one is missing). `mosh` is needed for Mosh sessions, `gnome-keyring` or KWallet so saved passwords are encrypted (not needed if you use your own encryption password, but needed for "Remember it on this computer"), and your user must be in the `dialout` group for serial ports. The Linux builds need glibc 2.39 or newer (Ubuntu 24.04+, Debian 13+, Fedora 40+).

**All versions:** every released version is listed at [github.com/Sreekanth-Maro/Maroshell/tags](https://github.com/Sreekanth-Maro/Maroshell/tags). To get the installer for a version, open it from there (or from the Releases page) and download `MaroShell-Setup-<version>.exe` under *Assets*. The *Source code* archives are not the installer.

## macOS, step by step

*A standalone copy of this guide for websites and handouts, with a troubleshooting table and FAQ, is in [docs/macos-install.md](docs/macos-install.md).*

MaroShell for macOS is **not signed with an Apple Developer ID and not notarized** (Apple charges US$99 a year for that). The app is the same code that runs on Windows and Linux, but macOS cannot check who made it, so it shows warnings the first time. Nothing is wrong with the file: you only have to allow it once. Needs **macOS 13 (Ventura) or newer**.

### 1. Download the right file
> **"x64" does not mean "64-bit"**: every Mac is 64-bit. `x64` is for old **Intel** Macs only; a Mac with an **Apple M1 / M2 / M3 / M4** chip needs **arm64** (the x64 file also runs there, through Rosetta, but slower and without built-in RDP).

Apple menu → **About This Mac**. Under *Chip*: **Apple M1, M2, M3, M4 …** → download `MaroShell-<version>-mac-arm64.zip`. **Intel** → download `MaroShell-<version>-mac-x64.zip`. (Both are on the [Releases page](https://github.com/Sreekanth-Maro/Maroshell/releases).)

*Optional but recommended: check the download.* In Terminal: `shasum -a 256 ~/Downloads/MaroShell-*-mac-arm64.zip` and compare the result with the line for that file in `SHA256SUMS.txt` on the same release page.

### 2. Unzip it
Double-click the zip in Downloads (Safari may already have done it). You get a folder with `MaroShell.app`, `open-maroshell.command` and `README-FIRST.txt`. Use Finder's unzip, not the `unzip` command in Terminal (it can damage the app's internal links).

### 3. Run the one-time setup script
macOS marks everything downloaded from the internet as "quarantined" and Apple Silicon refuses programs without a signature. The script fixes both on your own Mac, using only tools that come with macOS:
1. Press **⌘ Space**, type **Terminal**, press Return.
2. Type `bash ` (the word *bash* and a space), then **drag the file `open-maroshell.command` from the folder into the Terminal window**, and press **Return**.
3. It prints `signed (ad hoc)` and MaroShell opens.

If you prefer to do it by hand: `xattr -cr MaroShell.app` then `codesign --force --deep --sign - MaroShell.app`.

### 4. If macOS still blocks it (the security warning)
You may see *"MaroShell" cannot be opened because Apple cannot check it for malicious software*, or *Apple could not verify "MaroShell" is free of malware*. Click **Done** (not *Move to Bin*), then:
1. Open **System Settings → Privacy & Security**.
2. Scroll down to the **Security** section: *"MaroShell" was blocked to protect your Mac* (this is the "downloaded from the internet" warning).
3. Click **Open Anyway**, enter your Mac password or use Touch ID, then **Open** in the next box.
You only do this once.

### 5. Move it to Applications (optional)
Drag `MaroShell.app` into **Applications**. Do this *after* step 3. Then open it from Launchpad or Spotlight like any app. The first time, if macOS asks, repeat step 4.

### 6. Allow the Keychain (this is what protects your saved passwords)
The first time MaroShell starts (or the first time you save a password) macOS asks: *"MaroShell wants to use your confidential information stored in "… Safe Storage" in your keychain."*
1. Type your **Mac login password** (the one you use to unlock the Mac).
2. Click **Always Allow**. (*Allow* asks again every time.)

MaroShell stores one random key in your login Keychain and uses it to **encrypt every password and key passphrase you save**; the sessions file only holds encrypted text. If you click *Deny*, saved passwords cannot be protected, and MaroShell tells you. After you update to a new version macOS may ask once more, because it treats the new app file as a new program: enter the password and *Always Allow* again. You can also add your own extra *encryption password* in **Settings → Encryption password…** (see below).

### 7. Optional extras (Homebrew)
Install [Homebrew](https://brew.sh) if you do not have it, then:
| For | Run in Terminal |
|---|---|
| **RDP** (Windows Remote Desktop) | **Nothing to install on Apple Silicon:** FreeRDP is inside the app, and the remote desktop opens in its own window. The Intel download does not include it yet: run `brew install freerdp` there. |
| **X11 forwarding** (graphical programs from a server) | `brew install --cask xquartz`, then log out and in once |
| **Mosh** sessions | `brew install mosh` |

### 8. Updating and removing
**Update:** when the **⬆ Update** badge appears, click it and **Update now**, exactly as on Windows and Linux. MaroShell downloads the right zip for your Mac (Apple Silicon or Intel), checks it against the signed checksum list, unpacks it, signs it on your Mac, swaps it for the running copy and restarts. It works when MaroShell is in a folder you can write to (Applications is fine); if it was opened straight from the downloaded folder or a disk image, drag it into Applications first. macOS may ask for the Keychain password once more after an update (choose *Always Allow*). If an update ever cannot be applied, the dialog says why and links to the download. Your sessions and settings are kept. To remove MaroShell: delete `MaroShell.app`; your data is in `~/Library/Application Support/maroshell`.

### Shortcuts on the Mac
`⌘N` new session · `⌘T` local terminal · `⌘W` close pane · `⌘D` / `⌘⇧D` split · `⌘F` find · `⌘K` clear · `⌘+` / `⌘-` font size · `⌘C` / `⌘V` copy and paste. `Ctrl+C` and every other `Ctrl` key go to the remote program.

## Build from source

```
npm install
npm start        # run
npm run dist        # Windows: dist\MaroShell-Setup-<version>.exe
npm run dist:linux  # Linux: dist/MaroShell-<version>-linux-x64.AppImage and .deb
npm run dist:mac    # macOS (on a Mac): dist/MaroShell-<version>-mac-arm64.dmg and -mac-x64.dmg
python tools/build-mac-zip.py   # macOS zips from any computer (what the release uses): dist-local/mac/
npm run smoke -- <path to the built executable>   # end-to-end check of a build
```

Node 20+. Windows builds need Windows (the RDP helper is C#); Linux builds need a Linux machine with `python3`, `make` and `g++` (for `node-pty`). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Where your data lives

`%APPDATA%\maroshell\` on Windows, `~/.config/maroshell/` on Linux — `sessions.json` (secrets encrypted with Windows' per-user protection or the desktop keyring on Linux, or with your encryption password when you set one), `vault.json` (only when you set an encryption password: a random salt and an encrypted check value, never the password or the key), `known_hosts.json`. Details and caveats in [SECURITY.md](SECURITY.md).

## Transfers

Uploads and downloads in the file panel (SFTP, FTP, S3) do not block the window. They appear in the **Transfers bar** above the status bar: a progress bar with size, speed and time left for each, a queue (one transfer at a time per connection; the next starts when the one before it ends) and a **Cancel** button (a half-copied file is removed; a download never replaces an existing file until it is complete). Closing the tab cancels its transfers. *Download to the Downloads folder* (right-click) skips the folder question. A failure stays in the bar with the reason until you dismiss it.

## Port forwards, agent forwarding and keys

- **Port forwards** (session dialog, one per line): `8080:db.internal:5432` opens a local port that reaches that host through the server; `R 9000:localhost:3000` makes the **server** listen on 9000 and sends connections back to your localhost:3000 (like `ssh -R`); `D 1080` starts a **SOCKS5 proxy** on localhost:1080 whose connections leave through the server (like `ssh -D`; point a browser or `curl --socks5-hostname` at it). Listeners are on the loopback only.
- **Forward my SSH agent** (tick in the session dialog, like `ssh -A`): the server can use the keys in your agent (Windows: the *OpenSSH Authentication Agent* service; macOS and Linux: `ssh-agent`) to hop on to other servers without copying keys. Anyone who is administrator on that server can use your agent while you are connected, so turn it on only for servers you trust.
- **Generate an SSH key** (Settings, or the *Generate…* button next to the key file of a session): Ed25519 (recommended), RSA 4096 or ECDSA, an optional passphrase, saved with owner-only permissions; then *Copy public key* or **Install on the open server** (adds it to `~/.ssh/authorized_keys`, like `ssh-copy-id`).

## Importing sessions from other programs

**Import / Export → Import from…** reads your **OpenSSH config** (`~/.ssh/config`: hosts, ports, users, `IdentityFile`, `ProxyJump` chains, `LocalForward` / `RemoteForward` / `DynamicForward`, `ForwardAgent`, `Include` files, `Host *` defaults), **PuTTY** (the registry on Windows, `~/.putty/sessions` elsewhere: SSH, Telnet and serial sessions with their forwards) and **MobaXterm** (`MobaXterm.ini` or an exported `.mxtsessions` file: SSH, SFTP, Telnet, RDP, VNC and FTP sessions, in their folders). Importing the same file again adds nothing new. Passwords are not imported (none of these programs keeps them in a form that can be read): open a session and type it once. A list that contains forwards, agent forwarding or X11 forwarding asks first, because a forwarded agent or screen can be used by the server. Things that cannot be carried over (for example `ProxyCommand`) are named in the status bar.

## Encryption password for saved passwords

Optional. It protects the passwords, key passphrases and S3 secrets that MaroShell saves, with a password only you know.

- **When it is offered:** the first time you save a session that has a password. The box explains that the password is **not stored anywhere and never sent anywhere, and that nobody can recover it, not you and not the MaroShell developers**. If you forget it, the saved passwords can never be read again and you type them in again; your sessions themselves stay.
- **Your choices in that box:** *Encrypt and save*, *Save without it* (keeps the default protection from your Windows login or Linux keyring, and the question is not asked again), or *Cancel* (back to the form, nothing saved).
- **It does not nag.** MaroShell starts straight in and shows your session list with no password. The password is asked **once per start, only when a saved password is needed**: connecting to a session that has one, editing it, copying it, or import / export. Sessions without a saved password open as usual. Saving more sessions never asks again.
- **How it is protected:** each secret is sealed with AES-256-GCM using a key made from your password with scrypt (a slow, memory-hard function). `vault.json` holds only a random salt and an encrypted check value. The key lives in memory only. Wrong guesses are slowed down.
- **While locked:** no saved password is revealed, saving a new password is refused, and import / export waits for the password. Connections that are already open keep working.
- **Remember it on this computer** (optional, off by default): keeps the key in the Windows or Linux system keyring so this computer never asks. It needs a working keyring.
- **Settings → Encryption password…** sets it, changes it (needs the current one) or turns it off (secrets go back to the system keyring). **Settings → Lock saved passwords now** forgets the key until the next time one is needed.

## Themes

**Settings → Appearance…** recolours the window. The layout never changes: nothing moves or resizes. Pick a theme, then one of its terminal colour schemes; the open terminals change at once, the choice is remembered, and **Reset** returns to the original look.

| Theme | Look | Terminal colour schemes |
|---|---|---|
| **MaroShell Black** (default) | The original OLED black with neon cyan and violet | Neon · Green Phosphor · Amber Glow · Frost |
| **Midnight Black** | Blue-tinted deep black | Midnight Ink · Moonlight · Indigo Night · Polar |
| **Graphite Night** | Neutral dark grey, warm orange accents | Graphite · Ash · Copper · Mono Steel |
| **Deep Ocean** | Dark teal and sea blue | Abyss · Lagoon · Kelp · Coral Reef |
| **Ember Dusk** | Warm dark with an orange glow | Ember · Sandstone · Rosewood · Ash Gold |
| **Evergreen** | Forest dark with fresh green | Evergreen · Moss · Fern · Pine Mist |
| **Violet Dusk** | Deep purple with pink highlights | Violet · Orchid · Nebula · Plum Wine |

The built-in output highlighting (IPs, errors, warnings…) follows the chosen terminal scheme. There is no light theme yet.

## Monitoring RDP hosts

The bar for RDP reads the remote Windows machine over WMI/WinRM with the saved RDP account, not over the remote-desktop connection itself:
- The account must be an **administrator** on the target, and the target must be reachable on WinRM (TCP 5985) or DCOM (TCP 135). Windows servers usually allow WinRM already.
- If the target is not in your domain, Windows requires it to be listed in your PC's WinRM *TrustedHosts* (run once in an administrator PowerShell: `winrm set winrm/config/client '@{TrustedHosts="<host>"}'`) or DCOM must be reachable. MaroShell never changes this setting itself; the bar tells you when it is the problem.

## Known limitations

- **macOS:** the app is not notarized (that needs a paid Apple Developer account), so Gatekeeper asks you to confirm it once (see Install). **RDP** uses FreeRDP, which is **included in the Apple Silicon download** (the Intel download needs `brew install freerdp`); it opens in its own window, not inside the tab, and there is no monitoring bar for RDP hosts (that needs Windows). **X11 forwarding** needs XQuartz. WSL does not exist on a Mac. Saved passwords are protected by the macOS Keychain. Tested by hand on an Apple Silicon Mac; Intel Macs run the same code but have not been tried.

- **X11 forwarding** (`ssh -X` style, a checkbox on SSH sessions) needs an X server on your computer: the desktop's own on Linux, or one you install on Windows (VcXsrv, X410, Xming). MaroShell has no X server of its own. WSL GUI apps work through WSLg.
- **Mosh** needs `mosh` installed: inside your WSL distribution on Windows, on the machine itself on Linux.
- **RDP** uses Windows' built-in RDP client control (`mstscax.dll`) hosted by a small helper, `rdphost.exe`, which is drawn as a borderless window over the tab. It is hidden automatically while a menu or dialog is open. Inside it, use Windows' own shortcuts (e.g. `Ctrl+Alt+End` for Ctrl+Alt+Del).
- S3: folders cannot be renamed; deleting a whole bucket is intentionally unsupported.
- **Linux differences:** RDP runs in FreeRDP (Microsoft's RDP control only exists on Windows) and its window is embedded in the tab when you are logged in to an X11 session (on Ubuntu choose "Ubuntu on Xorg" on the login screen). On a Wayland session it opens in its own window instead; `MARO_FORCE_X11=1` forces XWayland to try the embed there. *Monitoring an RDP host* needs the Windows version (it uses PowerShell); SSH hosts, including Windows servers over SSH, are monitored on both. *WSL sessions* are Windows-only. Without a keyring, saved passwords are stored unprotected and the session dialog says so.
- **Encryption password:** it cannot be recovered if forgotten. It protects saved data, not connections that are already open, and "Remember it on this computer" needs a system keyring. Not tested on Linux by hand.
- Not covered by the automated tests: a full RDP desktop session on a real Windows host, real AWS S3, the native close prompt for unsaved files, and a real Ubuntu desktop session (see Testing).

## Testing

`npm test` runs the unit tests: editor text codec, session import, **encryption password (`tools/test-vault.js`)**, **themes (`tools/test-themes.js`, including readable colour contrast for every colour)**, platform helpers, update download and checksum check. CI runs them on Windows and Linux before every release, then smoke-tests the packaged app.

The deeper end-to-end suites are in `tools/qa/`. They drive the real app over the Chrome DevTools protocol, against SSH (with a jump host), FTP, S3, Telnet and VNC servers started in Docker where a server is needed:

- `e2e.js`, `files-test.js`, `sections2.js`: sign-in methods, tunnels, auto-reconnect, host keys, terminal features, file browsing, monitoring, serial (Linux), damaged data files and 600 saved sessions. Release 2.6.1 passed about 400 checks per platform on Windows and Linux.
- `vault-theme-test.js`: the encryption password and themes in the real app (62 checks): the first-save prompt and its warning, no prompt at start, asked once when needed, wrong and right password, remember on this computer, change, turn off, every theme, layout unchanged, choice kept after a restart.
- `ux-test.js`: following the terminal into folders the file panel cannot list (no error left in the status bar), the Local shell chooser, and Clear / Log next to a remote-desktop pane.
- `vnc-clip-test.js`: VNC clipboard in both directions, no echo, unicode.
- `monbar-test.js`: the monitoring bar sits on one line in the status bar and the session fills the freed space.
- `soak.js` with `run-soak-real.ps1` and `sample.ps1`: an endurance harness for one protocol at a time (SSH, Telnet, local, FTP, FTPS, S3, VNC). It samples CPU, memory, threads and handles every minute, checks file integrity by checksum, reconnects on a schedule and writes a PASS / PASS WITH ISSUES / FAIL / INCOMPLETE verdict. Protocols can run in parallel against a real server (the runner asks for the password; nothing is written to the logs).

Run them with a scratch profile (`--user-data-dir`), never your real one. Soak results so far: 60-minute runs of SSH, Telnet, Local, FTP, S3 and VNC against Docker stand-ins, and runs of 5 to 6 hours of SSH and Telnet (against a real server) and Local, found no crash, disconnect, checksum failure or memory growth (one single missed keystroke echo was logged in Local and not explained). Those longer runs ended early without an error from the app (the cause was not established; most likely the test runner was stopped), so **no protocol has completed a full 10-hour run yet**, and RDP, WSL, Mosh, Serial and FTPS have not been soak-tested.

## License

**Free to download and use — personal, business, commercial or not — but you may not sell it.**

MaroShell is © MaroConnect and released under the [MIT License with the Commons Clause](LICENSE). You can use, copy, modify and share it freely, including inside a company. You cannot sell it, or sell a product or service (hosting, paid support or consulting included) whose value comes mainly from MaroShell.

This makes MaroShell *source-available* rather than "open source" in the Open Source Initiative's strict sense, because the OSI definition does not allow restrictions on selling.

Third-party components keep their own licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Not affiliated with Mobatek / MobaXterm.

## Update notice

On start, MaroShell makes one request to the GitHub Releases API to see whether a newer stable version exists, and shows a **⬆ Update** badge if so (and in **Settings → Check for updates…**). Clicking *Update now* (after you confirm) downloads that release's installer (on Linux, the AppImage; on macOS, the zip for your Mac, which it unpacks, signs and swaps in), **verifies it against the SHA-256 checksum published in the same release**, installs it and restarts MaroShell. On Linux a `.deb` install updates through the system's password prompt (`pkexec`); if a copy cannot update itself, the dialog says why and links to the download. Nothing is installed without your click, and no data about you is sent. If you prefer to install manually, use the Releases page instead. To turn the check off, run `localStorage.setItem('noUpdateCheck','1')` in the developer console (Ctrl+Shift+I), or block `api.github.com`.
