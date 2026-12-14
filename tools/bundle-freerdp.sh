#!/bin/sh
# Linux only. Copies FreeRDP's X11 client and every shared library it needs (except glibc) into build/freerdp/ so the
# AppImage and .deb carry their own RDP client. Needs: sudo apt-get install freerdp3-x11
set -e
OUT="${1:-build/freerdp}"
BIN="$(command -v xfreerdp3 || true)"
[ -n "$BIN" ] || { echo "xfreerdp3 not found: sudo apt-get install -y freerdp3-x11" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT/bin" "$OUT/lib" "$OUT/licenses"
cp "$BIN" "$OUT/bin/xfreerdp3"
# glibc and the dynamic loader must come from the user's system; everything else travels with the app
SKIP='^(libc|libm|libdl|libpthread|librt|libutil|libresolv|libanl|libnss_[a-z]+|libthread_db|ld-linux[-a-z0-9.]*)\.so'
ldd "$BIN" | awk '/=>/ && $3 ~ /^\// { print $3 }' | sort -u | while read -r lib; do
  name="$(basename "$lib")"
  echo "$name" | grep -Eq "$SKIP" && continue
  cp -L "$lib" "$OUT/lib/$name"
done
cp /usr/share/doc/freerdp3-x11/copyright "$OUT/licenses/FreeRDP-copyright.txt" 2>/dev/null || true
echo "FreeRDP $("$BIN" --version 2>/dev/null | head -1)" > "$OUT/VERSION.txt"
echo "bundled $(ls "$OUT/lib" | wc -l) libraries, $(du -sh "$OUT" | cut -f1)"
