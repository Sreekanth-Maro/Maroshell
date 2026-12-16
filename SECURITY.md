# Security policy

MaroShell stores credentials and opens network connections, so security reports are taken seriously.

**Please do not open a public issue for a vulnerability.** Use GitHub's *private vulnerability reporting* (Security tab → "Report a vulnerability") on this repository, and include steps to reproduce and the version.

## How secrets are handled

- Saved passwords and key passphrases are encrypted with the operating system's per-user store (Electron `safeStorage`; DPAPI on Windows). They can only be decrypted by the same Windows user on the same machine.
- Optional **encryption password** (offered when you first save a password; Settings > Encryption password…): saved secrets are then sealed with AES-256-GCM using a key derived from the password with scrypt. The key is only kept in memory (asked once per start, when a saved password is needed), unless you choose "Remember on this computer", which keeps it in the system keyring. `vault.json` holds a random salt and an encrypted check value, not the password. Wrong guesses are delayed. **There is no recovery if the password is forgotten.**
- On Linux the key comes from the desktop keyring (libsecret / KWallet). **If no keyring is available, passwords are stored unprotected** and the session dialog warns about it.
- `sessions.json` lives in `%APPDATA%\maroshell` (Windows) or `~/.config/maroshell` (Linux). Anyone running code as your Windows user can ask the app to decrypt it, as with any desktop password manager that has no master password.
- **Export** can include passwords in plain text. The app asks first; treat such a file like a password.
- The Linux downloads include FreeRDP (from Ubuntu's package archive) and the libraries it needs. They are updated only when MaroShell is rebuilt, so FreeRDP security fixes arrive with new MaroShell releases.
- On Linux, RDP is handed to FreeRDP with the arguments, password included, written to its standard input (`/args-from:stdin`), so the password never appears in the process list. The AppImage runs without Chromium's sandbox (an AppImage cannot carry a setuid helper); the `.deb` keeps it.
- RDP passwords are sent to the `rdphost.exe` helper over a pipe (never on a command line) and handed to Windows' RDP control; nothing is written to Windows Credential Manager.
- SSH host keys are trusted on first use (SHA-256) and a changed key is refused. FTPS validates certificates strictly.

Out of scope: vulnerabilities that require an attacker who already controls your Windows account.
