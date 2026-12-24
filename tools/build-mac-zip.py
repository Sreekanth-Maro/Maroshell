# Assemble MaroShell.app for macOS (zip, one per CPU type) from the official Electron macOS build. electron-builder cannot target macOS from Windows or Linux,
# and GitHub's macOS build machines are not always available, so this does it without a Mac:  python tools/build-mac-zip.py   ->  dist-local/mac/
# The zip holds MaroShell.app (unsigned) plus open-maroshell.command, which signs it ad hoc on the user's Mac (Apple Silicon refuses unsigned native code).
import zipfile, tarfile, os, re, json, struct, subprocess, sys, time, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace('\\', '/'); CACHE = ROOT + '/dist-local/mac-cache'; OUT = ROOT + '/dist-local/mac'; os.makedirs(OUT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
pkg = json.load(open(ROOT + '/package.json', encoding='utf8')); VER = pkg['version']
EV = json.load(open(ROOT + '/node_modules/electron/package.json', encoding='utf8'))['version']   # the same Electron the other platforms use
for _a in ('arm64', 'x64'):
    _f = f'{CACHE}/electron-v{EV}-darwin-{_a}.zip'
    if not os.path.exists(_f): print('downloading', _f); urllib.request.urlretrieve(f'https://github.com/electron/electron/releases/download/v{EV}/electron-v{EV}-darwin-{_a}.zip', _f)
APP_FILES = [f for f in pkg['build']['files'] if '*' not in f and not f.startswith('!')]   # the same single files electron-builder packs (main.js, socks.js, importers.js ...); folders are added below
# production dependencies only
paths = subprocess.run('npm ls --omit=dev --all --parseable', cwd=ROOT, shell=True, capture_output=True, text=True).stdout.split('\n')
mods = sorted({p.strip().replace('\\', '/') for p in paths if '/node_modules/' in p.replace('\\', '/')})
top = []  # drop nested duplicates: a module inside another module's node_modules is included by walking its parent
for m in mods:
    if not any(m.startswith(t + '/') for t in top): top.append(m)
SKIP_DIR = re.compile(r'/(test|tests|__tests__|docs?|\.github|examples?)(/|$)', re.I)
SKIP_FILE = re.compile(r'(\.exe|\.map|\.md|\.markdown|\.d\.ts|\.ts\.map|\.log)$', re.I)
def skip(rel):
    if SKIP_FILE.search(rel) and not rel.endswith('package.json'): return True
    if SKIP_DIR.search('/' + rel): return True
    if re.search(r'/prebuilds/(win32|linux|android|freebsd)[^/]*/', '/' + rel + '/'): return True
    if re.search(r'^node_modules/monaco-editor/(esm|dev|min-maps)/', rel): return True
    if re.search(r'^node_modules/node-pty/(build|src|deps|scripts|third_party)/', rel): return True
    return False
files = []
for f in APP_FILES: files.append((f, ROOT + '/' + f))
for dirpath, dirs, fs in os.walk(ROOT + '/renderer'):
    for f in fs: files.append((os.path.relpath(os.path.join(dirpath, f), ROOT).replace('\\', '/'), os.path.join(dirpath, f)))
for m in top:
    for dirpath, dirs, fs in os.walk(m):
        for f in fs:
            full = os.path.join(dirpath, f); rel = os.path.relpath(full, ROOT).replace('\\', '/')
            if not skip(rel): files.append((rel, full))
# the xterm css / novnc are referenced from the renderer as ../node_modules/... : they are in `top` (production deps)
def icns(png):
    d = open(png, 'rb').read(); chunk = b'ic09' + struct.pack('>I', len(d) + 8) + d   # one 512x512 PNG
    return b'icns' + struct.pack('>I', len(chunk) + 8) + chunk
EXEC = re.compile(r'(spawn-helper|/bin/[^/]+$|\.sh$|\.command$)')
for arch in ['arm64', 'x64']:
    src = zipfile.ZipFile(f'{CACHE}/electron-v{EV}-darwin-{arch}.zip'); out = f'{OUT}/MaroShell-{VER}-mac-{arch}.zip'
    if os.path.exists(out): os.remove(out)
    z = zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6); n = 0
    for info in src.infolist():
        name = info.filename
        if name.startswith('Electron.app/Contents/Resources/electron.icns'): continue
        data = src.read(name); new = ZI = zipfile.ZipInfo(('MaroShell.app/' + name[len('Electron.app/'):]) if name.startswith('Electron.app') else name, info.date_time)
        ZI.external_attr = info.external_attr; ZI.create_system = 3; ZI.compress_type = zipfile.ZIP_STORED if name.endswith('/') else zipfile.ZIP_DEFLATED
        if name == 'Electron.app/Contents/Info.plist':
            t = data.decode('utf8')
            t = t.replace('<key>CFBundleDisplayName</key>\n\t<string>Electron</string>', '<key>CFBundleDisplayName</key>\n\t<string>MaroShell</string>').replace('<key>CFBundleName</key>\n\t<string>Electron</string>', '<key>CFBundleName</key>\n\t<string>MaroShell</string>')
            t = t.replace('com.github.Electron', 'com.maroshell.app').replace('electron.icns', 'maroshell.icns')
            t = t.replace('<key>CFBundleShortVersionString</key>\n\t<string>%s</string>' % EV, '<key>CFBundleShortVersionString</key>\n\t<string>%s</string>' % VER).replace('<key>CFBundleVersion</key>\n\t<string>%s</string>' % EV, '<key>CFBundleVersion</key>\n\t<string>%s</string>' % VER)
            t = t.replace('<key>LSApplicationCategoryType</key>', '<key>NSLocalNetworkUsageDescription</key>\n\t<string>MaroShell connects to the SSH, RDP, VNC and FTP servers you choose, including ones on your local network.</string>\n\t<key>LSApplicationCategoryType</key>')
            assert 'MaroShell' in t and 'com.maroshell.app' in t and 'maroshell.icns' in t; data = t.encode('utf8')
        z.writestr(ZI, data); n += 1
    base = 'MaroShell.app/Contents/Resources/'
    ic = zipfile.ZipInfo(base + 'maroshell.icns', time.localtime()[:6]); ic.external_attr = 0o644 << 16; ic.create_system = 3; z.writestr(ic, icns(ROOT + '/build/icon-512.png'), zipfile.ZIP_DEFLATED)
    for rel, full in files:
        zi = zipfile.ZipInfo(base + 'app/' + rel, time.localtime(os.path.getmtime(full))[:6]); zi.create_system = 3
        zi.external_attr = ((0o755 if EXEC.search('/' + rel) else 0o644) | 0o100000) << 16; zi.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(zi, open(full, 'rb').read()); n += 1
    # FreeRDP for macOS, built on a Mac by tools/build-freerdp-mac.sh (dist-local/freerdp-mac-<arch>.tar.gz): RDP then works without Homebrew
    tarp = f'{ROOT}/dist-local/freerdp-mac-{arch}.tar.gz'; fr = 0
    if os.path.exists(tarp):
        with tarfile.open(tarp) as tf:
            for m in tf.getmembers():
                nm = m.name[2:] if m.name.startswith('./') else m.name
                if not nm or m.isdir() or os.path.basename(nm).startswith('._'): continue   # '._x' files are macOS metadata, not part of the program
                zi = zipfile.ZipInfo(base + 'freerdp/' + nm, time.localtime()[:6]); zi.create_system = 3; zi.compress_type = zipfile.ZIP_DEFLATED
                if m.issym(): zi.external_attr = 0o120755 << 16; z.writestr(zi, m.linkname)
                elif m.isfile(): zi.external_attr = ((0o755 if m.mode & 0o111 else 0o644) | 0o100000) << 16; z.writestr(zi, tf.extractfile(m).read()); fr += 1
        print('  FreeRDP included:', fr, 'files from', os.path.basename(tarp))
    else: print('  no FreeRDP bundle for', arch, '(RDP will need: brew install freerdp)')
    helper = '#!/bin/bash\n# Run this once in Terminal (right-click > Open, or:  bash open-maroshell.command ). It makes the unsigned test build launchable on this Mac.\ncd "$(dirname "$0")" || exit 1\nxattr -cr MaroShell.app\n# Apple Silicon refuses unsigned native code, so sign the native modules first, then the app (ad hoc: no Apple account needed)\nfind MaroShell.app/Contents/Resources/app -type f \\( -name "*.node" -o -name spawn-helper -o -name "*.dylib" \\) -exec codesign --force --sign - {} \\;\n[ -d MaroShell.app/Contents/Resources/freerdp ] && find MaroShell.app/Contents/Resources/freerdp -type f -exec codesign --force --sign - {} \\;\ncodesign --force --deep --sign - MaroShell.app && echo "signed (ad hoc)"\nopen MaroShell.app\n'
    h = zipfile.ZipInfo('open-maroshell.command', time.localtime()[:6]); h.external_attr = (0o100755) << 16; h.create_system = 3; z.writestr(h, helper)
    r = zipfile.ZipInfo('README-FIRST.txt', time.localtime()[:6]); r.external_attr = (0o100644) << 16; r.create_system = 3
    z.writestr(r, f"MaroShell {VER} for macOS ({arch}) - not signed or notarized by Apple.\n\n1. Unzip (double-click the zip, or: ditto -x -k <zip> <folder>  -- not 'unzip', which can lose links).\n2. In Terminal:   bash open-maroshell.command\n   (it removes the download quarantine flag, signs the app ad hoc so Apple Silicon will run it, and opens it)\n   If macOS still blocks it: System Settings > Privacy & Security > scroll down > 'MaroShell was blocked' > Open Anyway.\n4. The first start asks for your Mac login password (Keychain): see the README, section 'macOS, step by step'.\n5. Needs macOS 13 or newer. RDP needs FreeRDP:  brew install freerdp\n\nNothing was compiled for this zip: the app is the official Electron {EV} with MaroShell's files added.\n")
    z.close(); print(arch, n, 'entries ->', out, round(os.path.getsize(out) / 1048576, 1), 'MB')
