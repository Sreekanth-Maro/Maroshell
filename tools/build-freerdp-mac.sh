#!/bin/bash
# Builds a small, self-contained FreeRDP for macOS (its SDL client) that MaroShell ships inside the app, so RDP works without "brew install freerdp".
# Run it ON A MAC (Apple Silicon or Intel), once per CPU type:      bash tools/build-freerdp-mac.sh
# Result: dist-local/freerdp-mac-<arm64|x64>.tar.gz   (bin/ + lib/ + licenses/). Copy that file to the computer that builds the MaroShell zips:
#   python tools/build-mac-zip.py   picks it up and puts it into MaroShell.app/Contents/Resources/freerdp
#
# Why not just copy Homebrew's freerdp: it needs FFmpeg, the X11 libraries and about twenty more, over 150 MB. This build leaves all of that out
# (no X11, no FFmpeg, no Kerberos ...), links FreeRDP itself statically, and only bundles the few libraries the SDL window needs.
set -euo pipefail
[ "$(uname -s)" = "Darwin" ] || { echo "This script must be run on a Mac." >&2; exit 1; }
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"   # Homebrew is not on the PATH in a non-interactive shell (ssh, cron)
command -v brew >/dev/null || { echo "Homebrew is needed (https://brew.sh). Install it, then run this script again." >&2; exit 1; }

ARCH_RAW="$(uname -m)"; case "$ARCH_RAW" in arm64) ARCH=arm64;; x86_64) ARCH=x64;; *) echo "unknown CPU $ARCH_RAW" >&2; exit 1;; esac
HERE="$(cd "$(dirname "$0")/.." && pwd)"; WORK="${TMPDIR:-/tmp}/maro-freerdp-build"; OUT="$WORK/out"
# inside the MaroShell repo the result goes to dist-local/; when this one file was copied somewhere else, it goes to ~/maroshell-freerdp/
if [ -f "$HERE/package.json" ] && [ -d "$HERE/tools" ]; then DIST="$HERE/dist-local"; else DIST="$HOME/maroshell-freerdp"; fi
mkdir -p "$DIST"; rm -rf "$WORK"; mkdir -p "$WORK" "$OUT"

echo "==> 1/6 build tools and libraries (Homebrew)"
brew install cmake ninja pkgconf openssl@3 sdl3 sdl3_ttf jansson uriparser libcbor cjson dylibbundler >/dev/null || brew install cmake ninja pkgconf openssl@3 sdl3 sdl3_ttf jansson uriparser libcbor dylibbundler
PREFIX="$(brew --prefix)"; SSL="$(brew --prefix openssl@3)"

echo "==> 2/6 FreeRDP source"
VER="${FREERDP_VERSION:-}"
if [ -z "$VER" ]; then VER="$(curl -fsS https://formulae.brew.sh/api/formula/freerdp.json | grep -o '"stable": *"[0-9.]*"' | head -1 | grep -o '[0-9][0-9.]*')" || true; fi
[ -n "$VER" ] || VER="3.10.3"
echo "FreeRDP $VER"
curl -fL --retry 3 -o "$WORK/src.tar.gz" "https://github.com/FreeRDP/FreeRDP/archive/refs/tags/$VER.tar.gz"
mkdir -p "$WORK/src"; tar -xzf "$WORK/src.tar.gz" -C "$WORK/src" --strip-components=1

echo "==> 3/6 configure (SDL client only, everything optional switched off)"
cmake -S "$WORK/src" -B "$WORK/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$OUT" \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 -DCMAKE_PREFIX_PATH="$PREFIX" -DOPENSSL_ROOT_DIR="$SSL" \
  -DBUILD_SHARED_LIBS=OFF -DBUILTIN_CHANNELS=ON -DBUILD_TESTING=OFF \
  -DWITH_CLIENT=ON -DWITH_CLIENT_SDL=ON -DWITH_CLIENT_SDL2=OFF -DWITH_CLIENT_SDL3=ON -DWITH_CLIENT_MAC=OFF -DWITH_X11=OFF -DWITH_WAYLAND=OFF \
  -DWITH_SERVER=OFF -DWITH_SHADOW=OFF -DWITH_PROXY=OFF -DWITH_SAMPLE=OFF -DWITH_MANPAGES=OFF \
  -DWITH_FFMPEG=OFF -DWITH_SWSCALE=OFF -DWITH_CAIRO=OFF -DWITH_OPENH264=OFF -DWITH_FUSE=OFF -DWITH_KRB5=OFF -DWITH_PCSC=OFF -DWITH_CUPS=OFF \
  -DWITH_OPUS=OFF -DWITH_FAAC=OFF -DWITH_FAAD2=OFF -DWITH_GSM=OFF -DWITH_LAME=OFF -DWITH_SOXR=OFF -DWITH_DSP_FFMPEG=OFF -DWITH_ALSA=OFF -DWITH_PULSE=OFF -DWITH_OSS=OFF -DWITH_PKCS11=OFF -DWITH_WEBVIEW=OFF -DWITH_WIN_CONSOLE=OFF -DCHANNEL_URBDRC=OFF -DWITH_LIBUSB=OFF

echo "==> 4/6 compile (a few minutes)"
cmake --build "$WORK/build" -j"$(sysctl -n hw.ncpu)"
cmake --install "$WORK/build"

BIN=""; for n in sdl-freerdp3 sdl-freerdp sdl3-freerdp xfreerdp3 xfreerdp; do [ -x "$OUT/bin/$n" ] && { BIN="$OUT/bin/$n"; break; }; done
if [ -z "$BIN" ]; then echo "No FreeRDP client was built. What was installed:" >&2; ls -R "$OUT" | head -40 >&2; echo "Look above in the output for a CMake line about SDL3 or WITH_CLIENT_SDL." >&2; exit 1; fi
echo "built: $BIN"

echo "==> 5/6 bundle the libraries the program needs, next to it (no Homebrew path may remain)"
mkdir -p "$OUT/lib"
rm -f "$OUT"/bin/winpr-*   # helper tools MaroShell does not use (and that dylibbundler is not asked to relocate)
dylibbundler -od -b -x "$BIN" -d "$OUT/lib" -p @executable_path/../lib/ -s "$PREFIX/lib" -s "$SSL/lib" >/dev/null
BAD="$(otool -L "$OUT"/bin/* "$OUT"/lib/* 2>/dev/null | grep -E "$PREFIX|/usr/local/(opt|lib|Cellar)" || true)"
if [ -n "$BAD" ]; then echo "Still pointing into Homebrew:" >&2; echo "$BAD" >&2; exit 1; fi
# the install_name_tool step above invalidates signatures, and Apple Silicon will not run unsigned code
for f in "$OUT"/lib/* "$OUT"/bin/*; do [ -f "$f" ] && codesign --force --sign - "$f" >/dev/null 2>&1 || true; done
rm -rf "$OUT/include" "$OUT/lib/pkgconfig" "$OUT/lib/cmake" "$OUT/share/man" "$OUT"/lib/*.a 2>/dev/null || true

echo "==> 6/6 licences and a test run"
mkdir -p "$OUT/licenses"
cp "$WORK/src/LICENSE" "$OUT/licenses/FreeRDP-LICENSE.txt" 2>/dev/null || true
for pkg in openssl@3 sdl3 sdl3_ttf jansson uriparser libcbor cjson freetype harfbuzz libpng brotli; do
  d="$(brew --prefix "$pkg" 2>/dev/null || true)"; for l in LICENSE LICENSE.txt COPYING LICENSE.md; do [ -f "$d/$l" ] && { cp "$d/$l" "$OUT/licenses/$pkg-$l"; break; }; done
done
echo "FreeRDP $VER, built on macOS $(sw_vers -productVersion) ($ARCH)" > "$OUT/VERSION.txt"
if "$BIN" --version 2>&1 | head -3; then echo "the program starts"; else echo "WARNING: it did not start; the output above says why" >&2; exit 1; fi
du -sh "$OUT" | cut -f1 | sed 's/^/size: /'
COPYFILE_DISABLE=1 tar -czf "$DIST/freerdp-mac-$ARCH.tar.gz" -C "$OUT" .
echo
echo "DONE: $DIST/freerdp-mac-$ARCH.tar.gz"
echo "Copy that file to the computer where the MaroShell zips are built (into its dist-local/ folder), then run:  python tools/build-mac-zip.py"
