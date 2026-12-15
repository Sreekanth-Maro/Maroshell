#!/bin/sh
# Linux only. Copies FreeRDP's X11 client and every shared library it needs (except glibc) into build/freerdp/ so the
# AppImage and .deb carry their own RDP client. Needs: sudo apt-get install freerdp3-x11 xdotool
set -e
OUT="${1:-build/freerdp}"
BIN="$(command -v xfreerdp3 || true)"
[ -n "$BIN" ] || { echo "xfreerdp3 not found: sudo apt-get install -y freerdp3-x11 xdotool" >&2; exit 1; }
XDO="$(command -v xdotool || true)"
[ -n "$XDO" ] || { echo "xdotool not found: sudo apt-get install -y xdotool" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT/bin" "$OUT/lib" "$OUT/licenses"
cp "$BIN" "$OUT/bin/xfreerdp3"
# glibc and the dynamic loader must come from the user's system; everything else travels with the app
SKIP='^(libc|libm|libdl|libpthread|librt|libutil|libresolv|libanl|libmvec|libBrokenLocale|libnss_[a-z]+|libthread_db|ld-linux[-a-z0-9.]*)\.so'
cp "$XDO" "$OUT/bin/xdotool"
for exe in "$BIN" "$XDO"; do
ldd "$exe" | awk '/=>/ && $3 ~ /^\// { print $3 }' | sort -u | while read -r lib; do
  name="$(basename "$lib")"
  echo "$name" | grep -Eq "$SKIP" && continue
  cp -L "$lib" "$OUT/lib/$name"
done
done
cp /usr/share/doc/freerdp3-x11/copyright "$OUT/licenses/FreeRDP-copyright.txt" 2>/dev/null || true
cp /usr/share/doc/xdotool/copyright "$OUT/licenses/xdotool-copyright.txt" 2>/dev/null || true
# Fail the build if anything we ship needs a newer glibc than the oldest system we support (Ubuntu 24.04 = 2.39)
MAXOK=2.39
for f in "$OUT"/bin/* "$OUT"/lib/*; do
  v="$(objdump -T "$f" 2>/dev/null | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -Vu | tail -1)"
  [ -n "$v" ] || continue
  if [ "$(printf '%s\n%s\n' "$v" "$MAXOK" | sort -V | tail -1)" != "$MAXOK" ]; then
    echo "ERROR: $f needs GLIBC_$v (> $MAXOK); build on ubuntu-24.04" >&2; exit 1
  fi
done
echo "FreeRDP $("$BIN" --version 2>/dev/null | head -1)" > "$OUT/VERSION.txt"
echo "bundled $(ls "$OUT/lib" | wc -l) libraries, $(du -sh "$OUT" | cut -f1)"
