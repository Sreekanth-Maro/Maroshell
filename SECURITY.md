# Security policy

Maroshell stores credentials and opens network connections, so security reports are taken seriously.

**Please do not open a public issue for a vulnerability.** Use GitHub's *private vulnerability reporting* (Security tab → "Report a vulnerability") on this repository, and include steps to reproduce and the version.

## How secrets are handled

- Saved passwords and key passphrases are encrypted with the operating system's per-user store (Electron `safeStorage`; DPAPI on Windows). They can only be decrypted by the same Windows user on the same machine.
- `sessions.json` lives in `%APPDATA%\maroshell`. Anyone running code as your Windows user can ask the app to decrypt it, as with any desktop password manager that has no master password.
- **Export** can include passwords in plain text. The app asks first; treat such a file like a password.
- RDP passwords are sent to the `rdphost.exe` helper over a pipe (never on a command line) and handed to Windows' RDP control; nothing is written to Windows Credential Manager.
- SSH host keys are trusted on first use (SHA-256) and a changed key is refused. FTPS validates certificates strictly.

Out of scope: vulnerabilities that require an attacker who already controls your Windows account.
