# Security policy

MaroShell stores credentials and opens network connections, so security reports are taken seriously.

**Please do not open a public issue for a vulnerability.** Use GitHub's *private vulnerability reporting* (Security tab → "Report a vulnerability") on this repository, and include steps to reproduce and the version.

## How secrets are handled

- Saved passwords and key passphrases are encrypted with the operating system's per-user store (Electron `safeStorage`; DPAPI on Windows). They can only be decrypted by the same Windows user on the same machine.
- Optional **encryption password** (offered when you first save a password; Settings > Encryption password…): saved secrets are then sealed with AES-256-GCM using a key derived from the password with scrypt. The key is only kept in memory (asked once per start, when a saved password is needed), unless you choose "Remember on this computer", which keeps it in the system keyring. `vault.json` holds a random salt and an encrypted check value, not the password. Wrong guesses are delayed. **There is no recovery if the password is forgotten.**
- On macOS the key is kept in the login Keychain (Electron `safeStorage`). The macOS app is **not signed with an Apple Developer ID and not notarized** (the setup script signs it ad hoc on your own Mac), so macOS shows security warnings the first time, and it does not update itself (the update dialog sends you to the release page), so every macOS download should be checked against `SHA256SUMS.txt` (and its signature, `SHA256SUMS.txt.sig`, made with the release key built into the app).
- On Linux the key comes from the desktop keyring (libsecret / KWallet). **If no keyring is available, passwords are stored unprotected** and the session dialog warns about it.
- `sessions.json` lives in `%APPDATA%\maroshell` (Windows) or `~/.config/maroshell` (Linux). Anyone running code as your Windows user can ask the app to decrypt it, as with any desktop password manager that has no master password.
- **Export** can include passwords in plain text. The app asks first; treat such a file like a password.
- The macOS (Apple Silicon) download includes FreeRDP too (built from FreeRDP's official source with only the SDL client; it ships with the few libraries it needs, signed ad hoc on your Mac by the setup script). Like the Linux copy, it is updated only when MaroShell is rebuilt, and the password is handed to it on standard input, never on the command line.
- The Linux downloads include FreeRDP (from Ubuntu's package archive) and the libraries it needs. They are updated only when MaroShell is rebuilt, so FreeRDP security fixes arrive with new MaroShell releases.
- On Linux, RDP is handed to FreeRDP with the arguments, password included, written to its standard input (`/args-from:stdin`), so the password never appears in the process list. The AppImage runs without Chromium's sandbox (an AppImage cannot carry a setuid helper); the `.deb` keeps it.
- RDP passwords are sent to the `rdphost.exe` helper over a pipe (never on a command line) and handed to Windows' RDP control; nothing is written to Windows Credential Manager.
- SSH host keys: the first time you connect to a server (or jump host) MaroShell shows its SHA-256 fingerprint and asks you to confirm it before anything is sent; it is then remembered and a changed key is refused. FTPS validates certificates strictly.
- Macros: recorded keystrokes are stored encrypted with the system keyring (`macros.json`), not in plain text. Anything you type while recording, including a password, is recorded, so do not type passwords while recording.
- Session logs (`Documents\MaroShell Logs`) contain whatever the terminal displayed. On Linux they are created readable by you only; on Windows they inherit your Documents folder's permissions. Treat them as sensitive.
- X11 forwarding is off unless you turn it on for a session, and an imported session file cannot turn it on without asking. The server is given a throw-away cookie, MaroShell substitutes your real X cookie itself (it never leaves your computer), and a connection without the throw-away cookie is refused. Programs you run on the server can still see your screen and keystrokes through X11, so use it only with servers you trust.
- Telnet and plain FTP send everything, including passwords, unencrypted. Use SSH, SFTP or FTPS when you can.
- Updates: the release's `SHA256SUMS.txt` is signed (Ed25519) with a private key held only in the repository's CI secrets, and MaroShell installs an update only if that signature matches the public key built into the app, then checks the file's SHA-256, and checks it again right before replacing the program. A release without a valid signature is not installed from inside the app (download it from the release page instead). The Windows installer itself is not code-signed with a Windows certificate, so SmartScreen may still warn.

Out of scope: vulnerabilities that require an attacker who already controls your Windows account.
