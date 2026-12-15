// MaroText helpers with no browser or Electron dependencies, so they can be unit tested with plain Node (tools/test-editor.js).
(function (root) {
  const ENCODINGS = [
    { id: 'utf-8', label: 'UTF-8' },
    { id: 'utf-8-bom', label: 'UTF-8 with BOM' },
    { id: 'utf-16le', label: 'UTF-16 LE' },
    { id: 'utf-16be', label: 'UTF-16 BE' },
    { id: 'windows-1252', label: 'Windows-1252 (Western)' },
    { id: 'iso-8859-1', label: 'ISO-8859-1 (Latin-1)' }
  ];
  const label = id => (ENCODINGS.find(e => e.id === id) || ENCODINGS[0]).label;

  // Looks at the first bytes: BOMs, NUL bytes (binary) and whether the whole file is valid UTF-8.
  function detect(bytes) {
    const b = bytes, n = b.length;
    if (n >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return { enc: 'utf-8-bom', binary: false };
    if (n >= 2 && b[0] === 0xFF && b[1] === 0xFE) return { enc: 'utf-16le', binary: false };
    if (n >= 2 && b[0] === 0xFE && b[1] === 0xFF) return { enc: 'utf-16be', binary: false };
    const head = Math.min(n, 8192); let nul = 0;
    for (let i = 0; i < head; i++) if (b[i] === 0) nul++;
    if (nul > 0) return { enc: 'utf-8', binary: true };
    try { new TextDecoder('utf-8', { fatal: true }).decode(b); return { enc: 'utf-8', binary: false }; } catch { return { enc: 'windows-1252', binary: false }; }
  }

  function decode(bytes, enc) {
    let b = bytes;
    if (enc === 'utf-8-bom' && b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) b = b.subarray(3);
    else if (enc === 'utf-16le' && b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) b = b.subarray(2);
    else if (enc === 'utf-16be' && b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) b = b.subarray(2);
    if (enc === 'iso-8859-1') { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; } // true Latin-1: byte = code point
    return new TextDecoder(enc === 'utf-8-bom' ? 'utf-8' : enc).decode(b);
  }

  let rev1252 = null;
  function reverse1252() {
    if (rev1252) return rev1252;
    rev1252 = new Map(); const d = new TextDecoder('windows-1252');
    for (let i = 0; i < 256; i++) { const ch = d.decode(Uint8Array.of(i)); if (!rev1252.has(ch)) rev1252.set(ch, i); }
    return rev1252;
  }

  // Returns { bytes, lossy }: lossy is true when some characters cannot be stored in the chosen encoding.
  function encode(text, enc) {
    if (enc === 'utf-8' || enc === 'utf-8-bom') {
      const body = new TextEncoder().encode(text);
      if (enc === 'utf-8') return { bytes: body, lossy: false };
      const out = new Uint8Array(body.length + 3); out.set([0xEF, 0xBB, 0xBF]); out.set(body, 3); return { bytes: out, lossy: false };
    }
    if (enc === 'utf-16le' || enc === 'utf-16be') {
      const le = enc === 'utf-16le', out = new Uint8Array(2 + text.length * 2);
      out[0] = le ? 0xFF : 0xFE; out[1] = le ? 0xFE : 0xFF;
      for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[2 + i * 2] = le ? c & 255 : c >> 8; out[3 + i * 2] = le ? c >> 8 : c & 255; }
      return { bytes: out, lossy: false };
    }
    if (enc === 'iso-8859-1') {
      const out = new Uint8Array(text.length); let lossy = false;
      for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c < 256) out[i] = c; else { out[i] = 63; lossy = true; } }
      return { bytes: out, lossy };
    }
    const map = reverse1252(), out = new Uint8Array(text.length); let lossy = false, n = 0;
    for (const ch of text) { // for..of walks code points; anything outside the table becomes '?'
      const v = map.get(ch);
      if (v === undefined) { lossy = true; out[n++] = 63; } else out[n++] = v;
    }
    return { bytes: out.subarray(0, n), lossy };
  }

  // Counts line endings. Returns 'LF' | 'CRLF' | 'CR' (the most common one) and whether the file mixes them.
  function eolOf(text) {
    let crlf = 0, lf = 0, cr = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13) { if (text.charCodeAt(i + 1) === 10) { crlf++; i++; } else cr++; } else if (c === 10) lf++;
    }
    const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
    const eol = crlf >= lf && crlf >= cr && crlf > 0 ? 'CRLF' : cr > lf && cr > 0 ? 'CR' : 'LF';
    return { eol, mixed: kinds > 1 };
  }

  // Config-style files Monaco does not know by name. Anything not listed falls back to Monaco's own detection (extension, file name, #! line).
  const LANG_BY_NAME = [
    [/^(\.?bashrc|\.?bash_profile|\.?bash_aliases|\.?profile|\.?zshrc|\.?zprofile|\.?zshenv|\.?kshrc|\.?xinitrc|\.?xsession|PKGBUILD)$/i, 'shell'],
    [/^(sshd?_config|ssh_config|.*\.(conf|cfg|ini|service|socket|timer|mount|target|desktop|rules|repo|properties|toml|env))$/i, 'ini'],
    [/^(\.?env(\..*)?|\.gitconfig|\.editorconfig|\.npmrc|resolv\.conf|sudoers)$/i, 'ini'],
    [/^(Dockerfile(\..*)?|Containerfile)$/i, 'dockerfile'],
    [/^(Makefile|GNUmakefile|.*\.mk)$/i, 'makefile'],
    [/^(.*\.(log|out|txt|text|md\.txt))$/i, 'plaintext']
  ];
  function langByName(name) { for (const [re, id] of LANG_BY_NAME) if (re.test(name)) return id; return null; }

  // Extensions that are almost certainly not text: double-click downloads these instead of opening the editor.
  const BINARY_EXT = /\.(png|jpe?g|gif|bmp|ico|webp|tiff?|psd|zip|gz|tgz|bz2|xz|7z|rar|tar|iso|img|dmg|exe|dll|so|dylib|bin|o|a|class|jar|war|pyc|pdf|doc|docx|xls|xlsx|ppt|pptx|mp3|mp4|mkv|avi|mov|wav|flac|ogg|woff2?|ttf|otf|sqlite|db|deb|rpm|apk|msi|whl)$/i;
  const looksBinaryName = name => BINARY_EXT.test(name);

  const api = { ENCODINGS, label, detect, decode, encode, eolOf, langByName, looksBinaryName };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.TextCodec = api;
})(typeof window !== 'undefined' ? window : globalThis);
