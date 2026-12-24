# Changelog

## 2.10.2
**No functional changes: a release to test the one-click update on macOS.**

- Published so that a Mac running 2.10.1 can update to it from inside the app (Settings → Check for updates… → Update now) for the first time. Nothing else changed.

## 2.10.1
**macOS updates itself with one click, like Windows and Linux; the website picks the right Mac download; PuTTY import fixed on Windows; clearer RDP message on a Mac.**

- **One-click update on macOS.** *Update now* downloads the zip for your Mac (Apple Silicon or Intel, chosen automatically), checks it against the signed checksum list (and again before using it), unpacks it, signs it on your Mac (the same steps as `open-maroshell.command`), and swaps it in after MaroShell quits, putting the old copy back if the swap fails, then starts the new one. Needs MaroShell to be in a folder you can write to (Applications is fine); a copy opened straight from the download folder or a disk image is told to move into Applications first. macOS may ask for the Keychain password again after an update (*Always Allow*).
- **Website: one Mac button.** The download page now shows one **Download for macOS** button like Windows and Linux; it chooses Apple Silicon or Intel for the visitor's Mac, and offers the other one as a small link.
- **`npm run release:mac`** (`tools/release-mac.js`): after the workflow has published a release, one command builds both Mac zips, uploads them, rewrites and re-signs `SHA256SUMS.txt` and checks the result from the outside (`--dry-run`, `--verify-only`). Every release now has the same files for Windows, Linux and macOS.
- **Fixed: PuTTY import on Windows found nothing.** A lost backslash in the registry path (in 2.10.0) made it always answer "No PuTTY sessions were found". Now checked against the real registry, and a test guards the spelling.
- **Clearer RDP message on macOS.** When FreeRDP is not available the message now says why: most often the Intel (`x64`) download is installed on an Apple Silicon Mac, and it tells you to download the `mac-arm64` file (which has RDP built in). The install guide now states that `x64` does not mean "64-bit".
- Tests: the macOS update helpers and the swap script (run with `sh`: replaces, waits for the old app, rolls back) in `tools/test-platform.js`.

## 2.10.0
**File transfers with progress, queue and cancel; remote and SOCKS5 port forwards; SSH agent forwarding; import from OpenSSH / PuTTY / MobaXterm; a built-in SSH key generator.**

- **Transfers bar.** Uploads and downloads (SFTP, FTP, S3) now run in the background instead of freezing the file panel. Each shows a progress bar with size, speed and time left; transfers on one connection queue up and run one after the other; **Cancel** stops one (a half-copied file is removed; an existing local file is never replaced until a download is complete). A failed transfer stays in the bar with the reason; closing the tab cancels its transfers; the panel refreshes itself when an upload finishes. New right-click item: *Download to the Downloads folder*. SFTP uses MaroShell's own pipelined copier (32 requests in flight, like ssh2's, but it can report progress and be stopped); FTP reconnects by itself after a cancel, and a cancelled single-file FTP upload removes the partial file.
- **Remote and SOCKS5 port forwards.** In the session's *Port forwarding* box: `R 9000:localhost:3000` (the server listens, connections come back to your computer, like `ssh -R`) and `D 1080` (a SOCKS5 proxy on `localhost:1080` through the server, like `ssh -D`), next to the existing `8080:host:80`. Listeners are loopback-only. A wrong line is explained in the dialog.
- **SSH agent forwarding** (*Forward my SSH agent*, like `ssh -A`), off by default; says so in the terminal when no agent is running.
- **Import from your OpenSSH config, PuTTY and MobaXterm** (Import / Export menu): hosts, users, ports, keys, `ProxyJump` chains (become jump hosts), forwards, `Include` and `Host *` defaults, folders; importing again does not duplicate; things that cannot be carried over are named. Imports containing forwards, agent or X11 forwarding ask first.
- **Generate an SSH key** (Settings, or *Generate…* next to the key file): Ed25519 / RSA 4096 / ECDSA, optional passphrase, owner-only file, fingerprint, *Copy public key* and **Install on the open server** (like `ssh-copy-id`).
- Tests: `tools/test-forwards.js` (15), `tools/test-importers.js` (13), more in `test-sessionsio.js`; `tools/qa/files-test.js` has 30 new transfer checks for SFTP, FTP and S3 (progress totals, cancel, no leftovers); `tools/qa/ux-test.js` runs the new features in the real app against real SSH, FTP and S3 servers.

## 2.9.1
**RDP is built into the Apple Silicon (M-series) Mac download, and two Local-terminal / file-panel tweaks.**

- **macOS RDP without Homebrew.** The Apple Silicon zip now contains FreeRDP 3.35 (a small build of its SDL client with the handful of libraries it needs, signed on your Mac by the setup script), so RDP tabs work out of the box; the remote desktop opens in its own window. The Intel zip does not include it yet (`brew install freerdp` there). `tools/build-freerdp-mac.sh` builds it on any Mac, and `tools/build-mac-zip.py` adds it to the zip.
- **Local button is back to a single button** (no extra arrow beside it). Click it for your default shell; **right-click it** to choose PowerShell, Command Prompt, PowerShell 7, Git Bash (macOS and Linux: the shells in `/etc/shells`). The *Shell* box in a Local session is unchanged.
- **No message when the file panel cannot follow the terminal.** After `sudo -i` or `cd /root` (or into any folder the login user cannot list), the panel now just stays on its current folder. The small orange note that 2.8.1 showed there is gone.
- Shell scripts in the repository keep Unix line endings (`.gitattributes`), so they run on a Mac or Linux when copied from Windows.

## 2.9.0
**macOS.** MaroShell now runs on macOS 13 or newer, on Apple Silicon and Intel Macs.

- **Downloads:** `MaroShell-2.9.0-mac-arm64.zip` (M1 and later) and `MaroShell-2.9.0-mac-x64.zip` (Intel). Unzip, then in Terminal run `bash open-maroshell.command` from the folder: it removes the download quarantine flag, signs the app on your own Mac (Apple Silicon refuses unsigned programs) and opens it. The app is **not notarized by Apple** (that needs a paid developer account), so macOS shows security warnings; if it still blocks the app, allow it under System Settings → Privacy & Security → **Open Anyway**. The first start asks for your Mac login password for the **Keychain** (click *Always Allow*): that key protects your saved passwords. A detailed guide is in the README, section *macOS, step by step*.
- **Everything that is plain network code works the same:** SSH (password, key, agent, jump hosts, tunnels, auto-reconnect), SFTP with the follow-the-terminal panel, FTP/FTPS, S3, Telnet, Mosh (`brew install mosh`), VNC, Serial, X11 forwarding (needs XQuartz), MaroText, macros, session logging, themes, the encryption password, the remote-monitoring bar for SSH hosts.
- **Mac keyboard:** `⌘N` new session, `⌘T` local terminal, `⌘W` close pane, `⌘D` / `⌘⇧D` split, `⌘F` find, `⌘K` clear, `⌘+` / `⌘-` zoom, `⌘C` / `⌘V` copy and paste. `Ctrl` keys, including `Ctrl+C`, always go to the remote program. There is a proper menu bar (Edit menu, Quit, Hide), so copy, paste and select-all work in every text box.
- **Local terminal** starts a login shell (like Terminal.app), so Homebrew and the rest of your PATH are available; the shell chooser lists the shells in `/etc/shells`.
- **RDP** opens in FreeRDP's own window; install it once with `brew install freerdp`. Until then the RDP tab says so and shows the command. There is no embedded RDP tab and no RDP monitoring bar (those are Windows features). **No WSL** on a Mac.
- **Saved passwords** are protected by the macOS Keychain.
- **No self-update on macOS** (the app is not notarized): the update dialog sends you to the release page. Every download is listed in `SHA256SUMS.txt`, which carries the release signature.
- XQuartz-style `DISPLAY` values (a socket path ending in `:0`) are understood by X11 forwarding.
- `tools/build-mac-zip.py` builds the macOS zips from any computer (the official Electron for macOS plus MaroShell's files), because GitHub's macOS build machines were not available. A manual workflow (`macos.yml`) can build `.dmg` files and add them to the release when one is.
- Tested by hand on an Apple Silicon Mac (starts, local terminal, SSH, shortcuts, Keychain). Intel Macs: same code, not run by the developer.

## 2.8.1
**Fixes: a stuck "SFTP: Permission denied", a choice of local shell, and Clear next to a remote desktop.**

- **"SFTP: Permission denied" no longer sticks (and no longer appears just from `cd`).** After `docker cp` (or anything that leaves a folder you may enter but not list, or a root-only folder after `sudo`/`su`), "Follow terminal folder" tried to open that folder over SFTP and put an error in the status bar. The error also never went away, even after other folders opened fine. Now following the terminal is quiet: if the panel cannot open the terminal's folder it stays where it was and shows a small note inside the panel ("The terminal is in /x, which this panel cannot open (no permission for user)"), which disappears when the terminal returns to a folder it can show. Errors from things you do yourself (typing a path, double-clicking) still go to the status bar, and now clear themselves as soon as a folder opens.
- **Local terminal: choose the shell.** The arrow beside **Local** (or a right-click on it) lists the shells on the computer: Windows PowerShell, Command Prompt (cmd), PowerShell 7 and Git Bash on Windows; the shells in `/etc/shells` on Linux. A **Local** session also has a *Shell* box. The page can only pick a name from that list, never a program path.
- **Clear and Log with a remote desktop in the tab.** When an RDP (or VNC) pane had the focus, Clear and Log said "Open a terminal first" even with a terminal next to it. They now act on the terminal in the same tab, and when there is none they say that the pane is not a terminal.
- FTP: tests for the folder-download rewrite from 2.7.3 (`tools/test-ftp.js`, a server that reports `../evil` and similar names; and against a real FTP server).
- Tests: `tools/qa/ux-test.js` (21 checks, in the real app) covers all of the above; the macro test in `tools/qa/e2e.js` now checks that `macros.json` is encrypted. The SSH sections of the end-to-end suite (93 checks) and the encryption-password suite (62 checks) pass.

## 2.8.0
**X11 forwarding.**

- **X11 forwarding for SSH sessions** (like `ssh -X`): tick *X11 forwarding* in the session dialog, then graphical programs started on the server (xclock, gedit ...) open on your computer. Linux uses the desktop's own X server; Windows needs one you run yourself (VcXsrv, X410, Xming) on `127.0.0.1:0`, or any display you type in the optional *Local X display* box. MaroShell has no X server of its own.
- The server only gets a throw-away cookie; MaroShell swaps in your real one, and refuses connections that do not carry the throw-away cookie. If the server refuses X11 or your X server is not running, the terminal says so and the session carries on.
- Imported session files can no longer switch X11 forwarding on unasked.
- Tested: `tools/test-x11.js` (14 checks, in `npm test`) against an ssh2 server, and the real app on Windows (TCP X server, explicit Xauthority, wrong cookie refused) and on Ubuntu 24.04 (Unix-socket X server, default `~/.Xauthority`) against OpenSSH with `xclock`/`xlogo`/`xdpyinfo`. Not tried with VcXsrv/X410, a Wayland session, or the packaged AppImage/.deb.

## 2.7.3
**Security hardening: signed updates, confirmation of new SSH servers, encrypted macros, safer FTP and auto-reconnect.**

- **New SSH servers must be confirmed.** The first connection to a server (and to a jump host) now shows its SHA-256 fingerprint and waits for you to trust it, instead of trusting it silently. Known hosts and the changed-key refusal work as before.
- **Macros are stored encrypted** (system keyring) instead of in the page's plain storage; macros from earlier versions are moved over automatically. Starting a recording now warns that everything typed, including passwords, is recorded.
- **Auto-reconnect stops** when the server refuses the login or the key is not trusted, instead of retrying the same wrong password 8 times (which can lock an account).
- **FTP:** names with line breaks are refused (they could inject FTP commands), and folder downloads now check every name the server reports, like SFTP and S3 do.
- Session logs are created private to your user on Linux. The encryption key is zeroed in memory on lock, change or turn-off, and the temporary backup made while changing the encryption password is overwritten before it is deleted.
- **Signed updates.** The release's checksum list is now signed with an Ed25519 key kept in the repository's CI secrets (`UPDATE_SIGNING_KEY`). One-click update installs only a release whose signature matches the public key built into the app, and re-checks the downloaded file's SHA-256 right before it replaces the program. An unsigned release shows "download from the release page" instead.
- GitHub Actions are pinned to exact commits instead of version tags.
- Telnet and plain FTP now warn that they are not encrypted, and turning on MultiExec with several terminals open asks first.
- The main process no longer accepts a shell program from the page, and the VNC status messages are shown as plain text.

## 2.7.2
**"Follow terminal folder" now works on servers that do not accept the marker variable, and the file panel refreshes by itself.**

- **Automatic refresh.** The file panel of an SSH tab re-reads the open folder every 2 seconds, so a file created or deleted in the terminal (or by a program on the server) appears or disappears on its own, without pressing Refresh. It redraws only when something changed, keeps your selection and scroll position, stays quiet on errors, and does nothing while the panel is folded away, on a tab that is not shown, or during a drag. A folder you opened by hand is never replaced by a refresh. Tested in `tools/qa/autorefresh-test.js` (13 checks: new file about 1 s, new folder, deletion, size change, selection kept, no redraw when unchanged, folded panel left alone).

- The file panel used to follow the terminal only when the server's SSH daemon accepted a marker variable (`LC_*`, the OpenSSH default on Ubuntu/Debian). On servers that do not (for example an `sshd_config` without `AcceptEnv LC_*`, or many Red Hat style defaults) the panel stayed in the home folder and you had to move it by hand.
- It now falls back to finding the tab's shell through its parent sshd process, which needs no setting on the server and types nothing into your terminal. Each tab is its own SSH connection, so several tabs on the same server each follow their own folder. The marker method is still tried first.
- **Works after `su -` / `sudo -i` (root shell).** The login user cannot read a root shell's folder on the server, so the panel used to stay where it was once you became root. It now also follows the prompt title the root shell sets (`root@host: /etc`). Only another user on the same machine is followed; a title from another machine (an `ssh` started inside the terminal) or a title that is not `user@host: folder` is ignored, and when you leave the root shell the normal check takes over again. The panel itself is still logged in as the login user, so root-only folders such as `/root` cannot be listed: the refusal is shown ("SFTP: Permission denied") and the panel stays where it was. Tested with `su -` in `tools/qa/rootfollow-test.js` (10 checks); `sudo -i` uses the same title but was not run.
- **Fast:** the shell is looked up once, then each check is a single `readlink` (about 8 ms instead of up to seconds on a server with many processes), and the panel is polled every 0.7 s instead of 1.5 s, so it follows a `cd` in well under a second. Without `ps` on the server it falls back to reading `/proc` one process at a time (slower on busy servers).
- Linux servers only (it reads `/proc`); other server types follow only if the shell announces its folder with the standard OSC 7 sequence, as before.
- Timed and tested against OpenSSH servers, one with and one without `AcceptEnv`: the old check found nothing on the second, the new one returns the right folder after each `cd`, and three tabs on one server each report their own folder.

## 2.7.1
**After an update the new version now opens by itself, and hidden errors are logged instead of opening Electron's "A JavaScript error occurred in the main process" box.**

- **Update restart:** the installer starts the new MaroShell while the old copy may still be shutting down. The new copy used to find the old one still holding the single-instance lock and quit silently, so nothing opened after the update. A copy started by the installer (`--updated`) now waits for the old one to finish (up to 30 seconds) and then opens. A normal second start still hands over to the running copy and quits, as before.
- An error that nothing else catches in MaroShell's main program is now written to `maroshell-errors.log` in your data folder (`%APPDATA%\maroshell\` on Windows, `~/.config/maroshell/` on Linux), with the time, version, platform and the full stack trace. The app keeps running and the status bar says that an internal error was logged. The file is kept small (one older copy, `.old`). Crashes of a helper or window process are logged there too.
- If MaroShell cannot start at all, it now shows one clear message with where the details are and exits, instead of leaving nothing on screen.
- **Settings > Show error log (for bug reports)** opens the folder with that file.
- Tested with `tools/qa/relaunch-test.js` (6 checks: a normal second start quits, an `--updated` start waits and opens once the old copy is gone, and gives up after 30 seconds) and `tools/qa/errlog-test.js` (12 checks: an uncaught error and an unhandled rejection are logged and the app keeps working, no log on a normal run, the log stays small, a start-up error ends the app with a log entry). The "no box" part is Electron's documented behaviour when a handler exists; it was not checked by screenshot.

## 2.7.0
**Optional master password for saved secrets, and themes with their own terminal colours.**

- **Encryption password for saved passwords.** The first time you save a session with a password, MaroShell offers to protect it with an encryption password of your choice, with a clear warning that it cannot be recovered by anyone, including the developers. After that it never interrupts you: MaroShell starts straight in, you see and can organise your sessions without it, and the password is asked **once per start, only when a saved password is actually needed** (connecting, editing, copying, import/export). Passwords are encrypted inside the app (AES-256-GCM, key made with scrypt). Only a random salt and an encrypted check value are stored, never the password or the key.
  - "Remember it on this computer" (optional) keeps the key in the Windows / Linux system keyring so it is not asked at all on this computer. Off by default.
  - "Save without it" keeps the previous behaviour (protected by your Windows login / Linux keyring) and the question is not asked again. Settings > Encryption password… sets, changes or turns it off at any time, and Settings > Lock saved passwords now forgets the key until the next use.
  - Wrong guesses are delayed. While locked nothing is revealed, saving a password is refused, and sessions without a saved password open as usual. Connections that are already open keep working.
- **Themes (Settings > Appearance…).** Seven themes with their own names: MaroShell Black (the original look and the default), Midnight Black, Graphite Night, Deep Ocean, Ember Dusk, Evergreen and Violet Dusk. Each recolours the window only; nothing moves or changes size. Each theme has four terminal colour schemes (28 in all), shown with a live preview, applied to open terminals at once and remembered. "Reset" returns to the original look.
- Tests: `tools/test-vault.js` (12 checks), `tools/test-themes.js` (13 checks, including readable contrast for every colour), `tools/qa/vault-theme-test.js` (62 checks in the real app: first-save prompt and warning, no prompt at start, asked once when needed, wrong and right password, remember on this computer, change, turn off, every theme, layout unchanged, persistence).

## 2.6.4
**The remote-monitoring bar moved from the tab row into the bottom status bar, on one line.**

- The stats of an SSH or RDP host (host name, CPU, RAM, network, uptime, user, disks) now sit in the status bar at the bottom of the window, between the status text and the version number. Nothing takes a row of its own any more, so the session fills everything from the tab row down to the status bar. This replaces the 2.6.3 placement in the tab row.
- The bar never wraps: on a narrow window the last items (the disks) are clipped first instead of dropping to a second line.
- Same behaviour for Windows and Linux hosts. It shows the stats of the active tab, or of the pane you clicked when a tab is split; tabs without monitoring show nothing. The Monitor switch in the sidebar still turns it on and off.
- Tested against an SSH server (`tools/qa/monbar-test.js`, 16 checks). The RDP bar uses the same code and layout but was not tested against an RDP host.

## 2.6.3
**The remote-monitoring bar moved into the tab row, giving the session a whole row of screen back.**

- The CPU, RAM, network, uptime, user and disk stats of an SSH or RDP host are now shown at the right end of the tab row instead of in their own row under the session. The session area reaches the bottom of the window.
- It shows the stats of the active tab, or of the pane you clicked when the tab is split. Tabs without monitoring (local terminal, FTP, S3) show nothing there. On a narrow window the bar wraps to a second line rather than cutting stats off. The Monitor switch in the sidebar still turns it on and off.
- Tested against an SSH server (`tools/qa/monbar-test.js`). The RDP bar uses the same code and layout but was not tested against an RDP host.

## 2.6.2
**VNC clipboard now works both ways, automatically.**

- **Copy on your PC, paste in the remote desktop.** Before, MaroShell only sent your clipboard to the VNC server when you pressed the toolbar Paste button, so a plain Ctrl+V inside the remote desktop pasted whatever the remote already had. Your clipboard is now handed to the remote when you connect, about every half second while the tab is in use, and the moment you switch back to MaroShell after copying in another program.
- Copy in the remote desktop, paste on your PC already worked and still does. The two directions no longer echo each other, and accented and non-Latin text (for example `café ✓ 日本`) arrives intact on servers that support it.
- Tested against a TigerVNC server in both directions (`tools/qa/vnc-clip-test.js`).
- **RDP clipboard is unchanged.** The Windows RDP control already redirects the clipboard (and FreeRDP on Linux already runs with `+clipboard`). If copy and paste still fails on a Windows host, check there that `rdpclip.exe` is running and that policy does not disable clipboard redirection (`fDisableClip` under `HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp`).

**Testing tools**
- New endurance (soak) harness, `tools/qa/soak.js`, with a runner for a real server, `tools/qa/run-soak-real.ps1`: runs one session type for hours, samples CPU, RAM, threads and handles every minute, logs every disconnect and failure, and checks file-transfer checksums. The password is asked for at run time and never written down.

## 2.6.1
**A full end-to-end quality pass on Windows and Linux: 38 bugs and weak spots fixed.** Every feature was driven through the real app against real SSH, jump-host, FTP, S3, Telnet and VNC servers (about 400 automated checks per platform), and the code was reviewed from three independent angles.

**Data loss and safety**
- **Deleting a link to a folder in the file browser used to delete the folder's contents** (SFTP). It now removes only the link.
- **A failed download no longer destroys a file that was already there** (SFTP, FTP and S3 download to a side file and rename it into place).
- **Typing while a file is being saved no longer marks the typed text as saved** in MaroText, and closing a file that is already gone no longer closes another one.
- Two quick questions in MaroText can no longer overwrite each other (this could block closing the window), and opening the same remote file twice quickly no longer creates two tabs.
- Saved-session changes are applied one at a time, so quick saves can never lose each other. A damaged `sessions.json` (cut off, wrong shape, junk entries, empty, or saved by Notepad with a byte-order mark) no longer hides your sessions or stops you saving: a backup is kept and the good entries are used.
- A sessions file exported with passwords is readable by you only.
- Importing a sessions file warns about sessions that type a command or open port forwards on connect, cleans odd values, and keeps jump hosts pointing at the imported copies.

**Crashes and hangs**
- A port-forward with an invalid port (for example 99999) used to crash the app when the session connected. Invalid forwards are now skipped with a message; ports are checked everywhere (session dialog, import, VNC, RDP, serial).
- A broken pipe to the Windows RDP helper could crash the app.
- Closing a tab while the jump host was still being contacted could leave the connection attempt hanging, and file-browser requests now end with an error when their connection closes instead of waiting forever.
- A crashed MaroText window can no longer block closing the app.
- With hundreds of saved hosts, the online/offline check no longer makes a new connection wait (on Linux a connection took 11 seconds while 600 hosts were being checked; now under half a second). At most 16 hosts are checked at a time, and a slow check is never started twice.

**Security**
- The update installer is downloaded into a private folder and created exclusively, so another user on the same computer cannot swap it between the check and the install (this mattered most for the Linux `.deb`, which is installed as root).
- The page can no longer hand the app arbitrary file paths: dropped files are turned into paths inside the trusted layer, and only from real file objects.
- Recursive downloads and uploads no longer follow links to folders (no more endless loops).
- A damaged `known_hosts.json` fails closed instead of trusting every server.

**Behaviour**
- **SSH agent sign-in now works on Linux** (it only worked on Windows). A key path starting with `~` works, and a missing key file gets a clear message.
- "Connect all" in a folder opened the sessions as nested splits; each now gets its own tab. Reconnecting one pane of a split keeps the layout and the tab.
- Quick connect: `10.0.0.5` no longer opens a saved session called `10.0.0.50`; IPv6 (`[::1]:22`) works; ports are checked.
- The session dialog tells you what is wrong (empty host, bad port, malformed port-forward line) instead of silently doing nothing.
- With MultiExec on, a program's terminal queries (cursor position, device attributes) no longer leak their answers into the other panes.
- The file-browser panel only follows the terminal folder in SSH sessions, refreshes after a failed delete, and never shows an older listing over a newer one.
- RDP to a refused port or an unknown host says so at once instead of after about 17 seconds.
- VNC passwords keep leading and trailing spaces; syntax colouring resets after an auto-reconnect; choosing a drive or `/` as the download folder works; closing a dropped VNC tab no longer logs a library error.

**Testing:** new test suites (`npm test` and `tools/qa/`) cover the file backends (SFTP, FTP, S3), every sign-in method, jump hosts, tunnels, auto-reconnect, host keys, terminal features, every protocol, damaged data files, update download integrity, scale (600 sessions) and more, on Windows and Linux.

## 2.6.0
**MaroText opens in its own window, and double-clicking a file always opens it there.**
- **Double-click a file** in the SFTP / FTP / S3 browser and the editor window opens with that file. The "Double-click a file" setting from 2.5.0 is gone: there is nothing to switch on. Images, archives and other binary-looking files still download on double-click; right-click → **Edit in MaroText** opens any file.
- **A separate window**, like MobaTextEditor: one MaroText window with a tab per file, so you can keep it beside your terminals. More files you open go into the same window. The **Edit** button in the toolbar opens (or brings forward) the window.
- **Unsaved files are protected at the window level:** closing the MaroText window, closing MaroShell, or starting an update while a file has unsaved changes asks first (Save / Don't save / Cancel). Cancel keeps everything open.
- The window title shows the file name, with a dot while it is modified.
- Everything else from 2.5.0 is unchanged (save back over SFTP / FTP / S3, conflict detection, encodings, line endings, Save As to a server).

## 2.5.0
**New: MaroText, a built-in editor for remote and local files.** Click **Edit** in the toolbar, or just double-click a file in the SFTP / FTP / S3 browser.
- **Edit on the server, save straight back.** Ctrl+S writes the file back over SFTP, FTP or S3. On SFTP the file is written in place, so its owner and permissions stay as they were. If someone changed the file after you opened it, MaroText tells you before overwriting (overwrite, reload, or save as).
- **A real editor:** Monaco, the engine behind VS Code. File tabs, syntax highlighting for 80+ languages (config files like `sshd_config`, `nginx.conf`, `.service`, `.bashrc`, Dockerfiles are recognised by name), find and replace, go to line, multi-cursor, code folding, minimap, word wrap, show whitespace, command palette (F1), dark and light theme, text zoom.
- **Encodings and line endings:** detected on open (UTF-8, UTF-8 with BOM, UTF-16, Windows-1252, Latin-1) and shown in the status bar, where you can reopen with another encoding, save in another one, and switch LF / CRLF. Files that are not valid UTF-8 are saved back byte for byte; you are warned before characters that the chosen encoding cannot hold are turned into `?`.
- **Safe by default:** modified files show a dot and ask before closing (also when you close the window), undo back to the saved text shows "Saved" again, binary-looking files and files over 5 MB ask first (over 100 MB are refused), local files are written through a temp file and renamed.
- **Save As** to this computer or to any connected server, **Reload**, **Save all**, optional trim trailing spaces / final newline. Local files open from **Open** or by dragging them onto the editor.
- Double-click a file: Settings can switch it back to "download" (binary-looking files such as images and archives still download).
- Tested against real SFTP, FTP and S3 servers, on Windows and Linux (the editor test now runs in the pipeline). The installer grows by about 2.5 MB.

## 2.4.4
**Linux: fixes the app not opening (invisible window) on Wayland desktops without GPU acceleration.** 2.4.3 forced MaroShell to run through XWayland, and on such machines (for example a virtual machine) the window never drew.
- MaroShell no longer forces XWayland. It starts the same way as 2.4.2 did.
- RDP is embedded in the tab when you are in an X11 session (on Ubuntu pick "Ubuntu on Xorg" at the login screen). On a Wayland session RDP opens in its own window, as in 2.4.2.
- Want to try the embed on Wayland anyway? Start MaroShell with `MARO_FORCE_X11=1`.
- 2.4.3 is now marked as broken for Wayland; install 2.4.4 over it.

## 2.4.3
**Linux: RDP now opens inside the tab, like on Windows.** The remote desktop is embedded in the session pane instead of a separate window.
- It follows the pane when you resize the window, drag the side pane, or switch tabs, and it hides behind menus and dialogs.
- Keystrokes go to the remote desktop while the pointer is over it; the pane also becomes the active one.
- If the window cannot be embedded (no X11 display), it opens in its own window as before.
- (2.4.3 also forced XWayland on Wayland desktops; that broke the window on machines without GPU acceleration and was removed in 2.4.4.)
- Linux downloads now also carry `xdotool` (BSD-3-Clause), which places the RDP window. Tested against a real RDP server at normal and 2x display scaling.

## 2.4.2
**Linux RDP: clear error messages.** When the Windows PC drops the connection, the error screen now shows the real FreeRDP error lines (not just the last one) and a plain hint for the usual causes: wrong user name or password, an account not allowed to use Remote Desktop, an unreachable port, or a certificate problem.

## 2.4.1
**Linux: fixes RDP failing with `GLIBC_2.43 not found`.** 2.4.0 bundled a system library (`libmvec`) built on a newer Linux than most desktops use, so FreeRDP could not start.
- The bundle now leaves all glibc libraries to the system, and the Linux build is pinned to Ubuntu 24.04.
- The build now fails if anything shipped needs a newer glibc than 2.39, so this cannot slip through again.
- Linux downloads need glibc 2.39 or newer (Ubuntu 24.04+, Debian 13+, Fedora 40+). Older systems can still use RDP by installing FreeRDP 3 themselves.

## 2.4.0
**Linux: RDP works out of the box.** The AppImage and the `.deb` now include their own FreeRDP (version 3.33), so there is nothing to install.
- MaroShell uses the bundled FreeRDP first and falls back to one installed on the system. The "Install FreeRDP now" prompt only appears if the bundled copy is somehow missing.
- Tested against a real RDP server (xrdp) in a clean Linux container with no FreeRDP installed: the encrypted connection, licensing, display, clipboard and audio channels all start.
- The pipeline now tests the bundled FreeRDP on every Linux build.
- Cost: the Linux downloads are about 35 MB larger (AppImage about 160 MB, `.deb` about 127 MB). They need glibc 2.34 or newer (Ubuntu 22.04+, Debian 12+, Fedora 35+).
- Fixed: the "FreeRDP is missing" screen could fail with an error instead of showing the install hint.
- The `.deb` no longer lists FreeRDP as a recommended package, since it carries its own.
- FreeRDP and its libraries are listed in `THIRD_PARTY_NOTICES.md`.

## 2.3.2
**Linux: one-click update now works for the `.deb` too.**
- Before, only the AppImage could update itself; a `.deb` install just opened the GitHub page. Now **Update now** downloads the `.deb`, checks its SHA-256, installs it through the system's own password prompt (`pkexec` + `apt-get`) and restarts MaroShell.
- When a copy genuinely cannot update itself (for example an AppImage in a read-only folder, or no password prompt available), the dialog now says why and the button reads **Download** instead of **Update now**.
- If you are on 2.3.1 or earlier with the `.deb`, install 2.3.2 by hand once; after that updates are one click. AppImage users update as before.

## 2.3.1
**Linux: RDP no longer needs manual setup.**
- When FreeRDP is missing, the RDP tab now shows what to run for your distribution and an **Install FreeRDP now** button. It uses the system's own password prompt, installs the right package with apt, dnf, pacman or zypper, and connects when it finishes.
- The `.deb` now recommends FreeRDP, so `sudo apt install ./MaroShell-*.deb` pulls it in automatically.
- Also finds a plain `freerdp` command, as some distributions name it.

## 2.3.0
**MaroShell for Linux.** Every release now ships both platforms, built by the same pipeline from the same code.
- **Downloads:** `MaroShell-<version>-linux-x64.AppImage` (runs anywhere, updates itself in one click) and `MaroShell-<version>-linux-x64.deb` (Debian / Ubuntu), next to the Windows installer. One `SHA256SUMS.txt` covers all of them. If either platform fails its build or its test, nothing is released.
- **Same features:** SSH / SFTP / Telnet / VNC / FTP / S3 / Serial, split panes, MultiExec, macros, jump hosts, auto-reconnect, session logging, colour highlighting, Linux and Windows server monitoring over SSH, follow-terminal-folder, import / export, the grouped toolbar, the resizable pane and the update dialog.
- **Where Linux differs:**
  - **RDP** opens in its own FreeRDP window (install `freerdp2-x11` or `freerdp3-x11`). The password is passed over stdin, never on the command line.
  - **Monitoring an RDP host** is Windows-only (it needs PowerShell). SSH hosts are monitored on both.
  - **WSL** sessions are Windows-only; Linux has a local shell, and Mosh runs `mosh` directly.
  - **Window frame:** Linux uses your desktop's own title bar; the update badge sits in the toolbar.
  - **Saved passwords** use the desktop keyring. If none is available the session dialog warns that they are stored unprotected.
- **Under the hood:** a new end-to-end smoke test (`npm run smoke`) runs against every build in the pipeline.

## 2.2.2
Small polish release, also used to confirm the one-click update from 2.2.1.
- The welcome screen now lists the **Clear** shortcut (Ctrl+Shift+K).

## 2.2.1
**Fix: one-click update closed the app but did not install or reopen it.**
- The updater no longer uses a hidden PowerShell helper (which antivirus and endpoint-protection tools can silently block). It now runs the installer directly, silently, and the installer starts the new version when it finishes.
- Downloaded installers left in the temp folder are cleaned up the next time MaroShell starts.
- If you are on 2.2.0 or earlier, install 2.2.1 manually once from the release page. After that, one-click updates use the new method.

## 2.2.0
**A tidier toolbar and a movable session pane.**
- **Split** is now one dropdown: split right or down, with the same session or pick another.
- **Copy, Paste and Clear** sit together as one group.
- **Import / Export** are one dropdown.
- New **⚙ Settings** menu holds: check for updates (the button blinks when one is available), re-check connectivity, font size (larger / smaller / reset), move the session pane left or right, reset its width, open the log folder, and About. The separate Updates, Check and Font buttons are gone.
- **Monitor** moved out of the toolbar to a small switch above the online / offline / unknown legend at the bottom of the session pane.
- The **session pane can be resized** by dragging its edge (double-click the edge to reset) and **docked to the left or right** from Settings. Both are remembered.

## 2.1.3
**Clear screen:** a new **Clear** toolbar button (also `Ctrl+Shift+K`, and in the tab and pane right-click menus) wipes the active terminal's screen and scrollback. It only clears what you see, so running programs and the shell are not touched.

Updates now have a proper home instead of a status-bar banner. A **⬆ Update x.y.z** badge appears in the title bar only when a new version exists. Click it, or click the version number at the bottom right, to open the update dialog: it shows "up to date", or the new version with its release notes, **Update now** / Later / View on GitHub, a download progress bar, and clear messages if the check or the install fails. The status bar no longer shows update text, and "Checking connectivity…" no longer stays on screen after a check.

## 2.1.2
Maintenance release with no functional changes. Published to test the one-click update from 2.1.1.

## 2.1.1
**Session logging and one-click updates.**
- **Session logging:** a new **Log** toolbar button (also in the tab and pane right-click menus) saves the active terminal to a plain-text file with a timestamp on every line, colour codes removed. Tick *Log all output of this session to a file* in a session's settings to log it from the moment it connects. Files go to `Documents\MaroShell Logs` (right-click menu: *Open log folder*). Logging keeps going across auto-reconnects and stops when you close the tab. Anything the terminal shows is logged, including command output, but not passwords you type (they are not echoed).
- **One-click update:** the "update available" notice now installs the update for you. It downloads the installer from this project's official GitHub release, checks it against the published SHA-256 checksum (a mismatching file is deleted, never run), installs silently and restarts MaroShell. Your saved sessions are kept. If anything fails it tells you why and offers the download page instead.

## 2.0.1
**Jump hosts, auto-reconnect and colourful terminals.**
- **Jump host (ProxyJump):** in an SSH session's settings, pick another saved SSH session under *Jump host*. MaroShell connects to it first and tunnels to the target through it, so servers on a private network work without a VPN. Jump hosts can be chained (up to 5 hops), each hop's host key is verified, jump connections close with the tab, and errors say which hop failed. Sessions behind a jump host show no online/offline dot, because your PC cannot probe them directly.
- **Auto-reconnect:** if an SSH connection drops (network loss, server reboot, keep-alive timeout), the same tab reconnects by itself with a countdown (2, 3, 5, 8, 13, 20, 30, 30 seconds), keeps your scrollback and re-runs the startup command. Press any key to cancel. Typing `exit` or closing the tab never reconnects. Turn it off per session with the *Auto-reconnect* checkbox.
- **Built-in colour highlighting:** terminal output is coloured automatically with the MaroShell palette, like MobaXterm: IP addresses (IPv4 and IPv6, with /prefix) and MAC addresses in purple, dates and times in cyan, URLs underlined, and status words such as ERROR/Failed/DOWN (red), WARNING/UNKNOWN (yellow), OK/UP/active/running (green). It never touches text the server already coloured, or full-screen programs (vim, htop, less). There is nothing to switch on or off.
- **Fix:** the toolbar menus (Split and Macros) closed themselves the instant you clicked their button, because the opening click also counted as a click-away. They now stay open until you pick an item or click elsewhere.

## 1.4.0
**Follow terminal folder.** The SFTP panel of an SSH tab has a new *Follow terminal folder* checkbox (on by default, remembered). When you `cd` in the terminal, the file panel jumps to the same folder. Manual browsing in the panel is never overridden; it only follows when the terminal's folder actually changes.
- Works on Linux servers with no setup on the server and nothing typed into your terminal: the shell is started with a marker variable (`LC_MARO`, accepted by OpenSSH's default `AcceptEnv LC_*`) and a short read-only check finds the shell's folder every ~1.5 s.
- Also follows any shell that already announces its folder with the standard OSC 7 escape sequence (works on any server type).
- Limits: not available on Windows servers; inside tmux/screen or a nested `su`/`sudo -i` shell the original login shell's folder is reported; servers that refuse `LC_*` variables need OSC 7.

## 1.3.1
Monitoring is now offered for **SSH and RDP sessions only**. The VNC monitoring option and its settings section were removed (VNC sessions have no bar). RDP monitoring is unchanged.

## 1.3.0
**Monitoring bar for RDP and VNC sessions.** RDP and VNC protocols cannot report CPU/RAM, so MaroShell reads the host separately and shows the same bar (host, CPU, RAM, network, uptime, logons, drives):
- **RDP:** reads the Windows host over WMI/WinRM using the RDP username and password you already saved (or your current Windows sign-in if left blank). Nothing extra to configure when the account is an administrator.
- **VNC:** new **Monitoring** section in the session settings: choose *Windows host (WMI)* or *Linux / Windows via SSH* and give the monitoring account. The password is saved encrypted like the others.
- Errors are explained in the bar (for example "host is not in the local WinRM TrustedHosts list", "RPC/DCOM unreachable", "access denied"), and credentials are passed to PowerShell over stdin, never on a command line.
- The bar sits under the remote desktop and the Monitor button turns all bars on or off.

## 1.2.1
**Remote monitoring now works on Windows servers too.** MaroShell detects the server type on connect: Linux is read from `/proc`, Windows (OpenSSH for Windows) is read with a short read-only PowerShell command, so the same bar shows host name, CPU %, RAM, network up/down, uptime, logged-on user (xN sessions) and every fixed drive (C:, D:, E: ...). Windows hosts are sampled about every 5 seconds because PowerShell is heavier. Other systems show a short "supports Linux and Windows" note.

## 1.2.0
**Remote monitoring bar** (like MobaXterm): every SSH pane shows a live status bar under the terminal with host name, CPU % with a mini graph, RAM used / total, network upload and download (Mb/s), uptime, logged-in user (xN sessions) and disk usage per mount. Colours turn amber / red when CPU or RAM is high or a disk is nearly full. Toggle it with the new **Monitor** toolbar button (remembered across restarts). Works on Linux servers; other systems show a short "needs Linux" note.
It reads `/proc` through a second SSH channel every 3 seconds, read-only, nothing is installed on the server, and it stops automatically when you turn it off or close the tab.

## 1.1.1
Removed the "N/M sessions online" counter from the status bar (the coloured dots on each session still show status).

## 1.1.0
Security and reliability release. Found by an end-to-end test pass plus a code review; each fix has a regression test.

**Security**
- Links printed by a remote server can no longer open a window that inherits the app's privileged bridge; http(s) links open in your default browser.
- File downloads (SFTP, FTP, S3) refuse remote names such as `..`, `a\b` or S3 keys containing `../`, so a hostile server cannot write outside the folder you chose.
- Imported session files are whitelisted: they can no longer carry a custom program to run.
- An unreadable `known_hosts.json` now fails closed instead of silently trusting every server.

**Data safety**
- A corrupt or temporarily locked `sessions.json` is never overwritten with an empty list; a damaged file is kept as `sessions.json.corrupt-<time>`.
- A saved password that cannot be decrypted is no longer erased when you edit and save the session.
- Session IDs are UUIDs (no collisions on large imports). Import/export/save errors are shown instead of failing silently.

**Fixes**
- A tunnel client reset could crash the app.
- Closing a tab while connecting no longer leaves the connection hanging; closing is immediate on a dead network.
- One session with an invalid port no longer stops all connectivity dots.
- SFTP: symlinked folders open as folders; a failed download no longer leaves a truncated file.
- S3: recursive delete reports objects it could not delete.
- Telnet negotiation split across packets no longer leaks control bytes.
- Sidebar no longer breaks for folders named `constructor` or `__proto__`; "Delete folder" deletes the whole folder even while a search filter is active.
- **Keyboard change:** inside a terminal, plain Ctrl+N / Ctrl+T / Ctrl+W now go to the remote program (readline, vim, tmux). Use Ctrl+Shift+N / Ctrl+Shift+T / Ctrl+Shift+W for new session, local terminal and close tab. Outside a terminal the old shortcuts still work.

## 1.0.2
In-app update notice; automatic release pipeline.

## 1.0.1
Consistent MaroShell branding; version shown in the status bar.
