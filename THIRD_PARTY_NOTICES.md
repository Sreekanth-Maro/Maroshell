# Third-party software

MaroShell is licensed under MIT + Commons Clause (see `LICENSE`); the components below keep their own licenses. It is built on these open-source projects, each under its own license:

| Project | License | Used for |
|---|---|---|
| [Electron](https://www.electronjs.org/) | MIT (bundles Chromium, see `LICENSES.chromium.html` in the installed app) | Application shell |
| [xterm.js](https://xtermjs.org/) + fit / search / web-links addons | MIT | Terminal emulator |
| [ssh2](https://github.com/mscdex/ssh2) | MIT | SSH, SFTP, port forwarding |
| [node-pty](https://github.com/microsoft/node-pty) | MIT | Local / WSL / Mosh terminals |
| [noVNC](https://novnc.com/) | **MPL-2.0** (used unmodified, under `node_modules/@novnc/novnc`) | VNC client |
| [ws](https://github.com/websockets/ws) | MIT | Local WebSocket bridge for VNC |
| [basic-ftp](https://github.com/patrickjuola/basic-ftp) | MIT | FTP / FTPS |
| [AWS SDK for JavaScript v3](https://github.com/aws/aws-sdk-js-v3) | Apache-2.0 | Amazon S3 and S3-compatible storage |
| [serialport](https://serialport.io/) | MIT | Serial consoles |
| Microsoft RDP ActiveX control (`mstscax.dll`) | Part of Windows; used through COM, not redistributed | RDP sessions |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) 0.52.2 | MIT | The MaroText editor component (shipped unmodified, `min` build) |
| [xdotool](https://github.com/jordansissel/xdotool) (unmodified, from Ubuntu) | BSD-3-Clause | Places the embedded FreeRDP window inside the RDP tab on Linux; shipped next to FreeRDP in `resources/freerdp` |
| [FreeRDP](https://www.freerdp.com/) 3.x (X11 client, unmodified, from Ubuntu) | Apache-2.0 | RDP sessions on Linux, shipped in the Linux downloads under `resources/freerdp` together with the shared libraries it needs (OpenSSL, X11 libraries, GnuTLS, Kerberos, ICU and others, each under its own license; copyright notice in `resources/freerdp/licenses`) |
| [electron-builder](https://www.electron.build/) | MIT | Packaging (build-time only) |

MPL-2.0 is file-level: if you modify noVNC's own files you must publish those modifications under MPL-2.0. MaroShell's own code is unaffected.

"MobaXterm" is a trademark of Mobatek. MaroShell is an independent project and is not affiliated with or endorsed by Mobatek.

## FreeRDP for macOS (Apple Silicon download)

The macOS download includes a FreeRDP build (SDL client, `tools/build-freerdp-mac.sh`) under `MaroShell.app/Contents/Resources/freerdp`, unmodified, with these libraries next to it. Licence texts are in `freerdp/licenses` where the project ships one.

| Component | License |
|---|---|
| [FreeRDP](https://www.freerdp.com/) 3.x | Apache-2.0 |
| [OpenSSL](https://www.openssl.org/) 3 | Apache-2.0 |
| [SDL 3](https://libsdl.org/) and SDL3_ttf | zlib |
| FreeType (with HarfBuzz, Graphite2, libpng, Brotli) | FreeType License / MIT / LGPL-2.1+ or GPL or MPL (Graphite2) / libpng License / MIT |
| GLib, PCRE2, gettext (libintl) | LGPL-2.1+, BSD, LGPL-2.1+ (dynamic libraries; you can replace them) |
| Jansson, uriparser | MIT, BSD-3-Clause |
