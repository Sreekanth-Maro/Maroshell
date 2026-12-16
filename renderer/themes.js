// MaroShell themes: each theme recolours the interface (the layout never changes) and offers its own terminal colour schemes.
// Loaded before app.js; applies the saved interface colours immediately so the window never flashes the default look.
(function () {
  const hx = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => { const A = hx(a), B = hx(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  const lift = c => mix(c, '#ffffff', 0.32);

  // Interface colours. bg/p1..p3 = surfaces from darkest to lightest, a1/a2 = accents. The rest follows from those unless given.
  const ui = (bg, p1, p2, p3, line, txt, dim, a1, a2, x = {}) => ({
    bg, p1, p2, p3, line, txt, dim, a1, a2, ok: '#2dff8a', bad: '#ff4d6d',
    inp: x.inp || mix(bg, '#000000', 0.45), edge: x.edge || mix(line, txt, 0.12), edge2: x.edge2 || mix(line, txt, 0.2),
    hov: x.hov || mix(p2, a1, 0.1), sel: x.sel || mix(p2, a1, 0.24),
    g1: x.g1 || mix(a1, '#000000', 0.22), g2: x.g2 || mix(a2, '#000000', 0.12),
    st1: x.st1 || mix(bg, a1, 0.24), st2: x.st2 || mix(bg, a2, 0.3)
  });
  // Terminal colour scheme. c = [red, green, yellow, blue, magenta, cyan]; the bright variants are made from them.
  const pal = (id, name, bg, fg, cur, sel, c) => ({
    id, name, term: {
      background: bg, foreground: fg, cursor: cur, selectionBackground: sel,
      black: mix(bg, '#000000', 0.4), red: c[0], green: c[1], yellow: c[2], blue: c[3], magenta: c[4], cyan: c[5], white: fg,
      brightBlack: mix(fg, bg, 0.5), brightRed: lift(c[0]), brightGreen: lift(c[1]), brightYellow: lift(c[2]), brightBlue: lift(c[3]), brightMagenta: lift(c[4]), brightCyan: lift(c[5]), brightWhite: '#ffffff'
    }
  });

  const THEMES = [
    {
      id: 'maroshell-black', name: 'MaroShell Black', note: 'The original look',
      ui: { bg: '#000000', p1: '#05060a', p2: '#0a0c12', p3: '#10131c', line: '#161a26', txt: '#c9d1e0', dim: '#6b7488', a1: '#00e5ff', a2: '#8a5cff', ok: '#2dff8a', bad: '#ff4d6d',
        inp: '#000000', edge: '#1d2335', edge2: '#252c40', hov: '#0c1220', sel: '#0d2a45', g1: '#00b7cc', g2: '#6d3df0', st1: '#003a45', st2: '#2a1670' },
      schemes: [
        { id: 'neon', name: 'Neon', term: { background: '#000000', foreground: '#d6deeb', cursor: '#00e5ff', selectionBackground: '#1f3a6e',
          black: '#000000', red: '#ff4d6d', green: '#2dff8a', yellow: '#ffd166', blue: '#4d9dff', magenta: '#c678ff', cyan: '#00e5ff', white: '#d6deeb',
          brightBlack: '#4a5268', brightRed: '#ff7a93', brightGreen: '#6dffad', brightYellow: '#ffe08a', brightBlue: '#7ab6ff', brightMagenta: '#d9a8ff', brightCyan: '#6ff3ff', brightWhite: '#ffffff' } },
        pal('green-phosphor', 'Green Phosphor', '#000000', '#3dff7a', '#3dff7a', '#0f3d1f', ['#ff6b6b', '#3dff7a', '#e6e65a', '#4fc3ff', '#d68cff', '#2ee6c8']),
        pal('amber-glow', 'Amber Glow', '#000000', '#ffb84d', '#ffb84d', '#4a3000', ['#ff6b4d', '#9bd14d', '#ffd24d', '#7fb2e6', '#e68cc0', '#6fd6c0']),
        pal('frost', 'Frost', '#000000', '#e6f1ff', '#9fd8ff', '#1f3a5e', ['#ff7a8a', '#7be3a0', '#f3d98a', '#6fb1ff', '#c3a2ff', '#7fe0f0'])
      ]
    },
    {
      id: 'midnight-black', name: 'Midnight Black', note: 'Blue-tinted deep black',
      ui: ui('#02040a', '#060a14', '#0b1020', '#111a30', '#172036', '#c5d0ea', '#7a88a8', '#4d9dff', '#7a5cff', { inp: '#010208' }),
      schemes: [
        pal('midnight-ink', 'Midnight Ink', '#02040a', '#cfd8f0', '#4d9dff', '#1b2f5e', ['#ff6b8b', '#5be6a0', '#ffd27a', '#5aa2ff', '#b48cff', '#4de0f0']),
        pal('moonlight', 'Moonlight', '#060a14', '#c8d3f5', '#82aaff', '#2a3a6e', ['#ff757f', '#c3e88d', '#ffc777', '#82aaff', '#c099ff', '#86e1fc']),
        pal('indigo-night', 'Indigo Night', '#070818', '#d4d6ff', '#a58bff', '#2e2a6e', ['#ff6fa3', '#6ff0b0', '#ffe27a', '#6f8bff', '#c58bff', '#6fe0ff']),
        pal('polar', 'Polar', '#02040a', '#eaf2ff', '#ffffff', '#27406e', ['#ff8a8a', '#8aeaa6', '#f5e08a', '#8ab8ff', '#d0a8ff', '#8aeaf5'])
      ]
    },
    {
      id: 'graphite-night', name: 'Graphite Night', note: 'Neutral dark grey with warm accents',
      ui: ui('#0e0e10', '#141416', '#1a1a1e', '#232328', '#2a2a30', '#d4d4d8', '#9a9aa6', '#ff9f43', '#ff6b6b', { inp: '#0a0a0c' }),
      schemes: [
        pal('graphite', 'Graphite', '#0e0e10', '#d8d8dc', '#ff9f43', '#3a3a44', ['#ff6b6b', '#8fd694', '#f2c75c', '#6fa8ff', '#c792ea', '#5ccfe6']),
        pal('ash', 'Ash', '#1a1a1e', '#cfcfd4', '#e0e0e6', '#404048', ['#ef7a7a', '#9ccf9c', '#e0c070', '#7aa5e0', '#bb94d8', '#70c8d8']),
        pal('copper', 'Copper', '#0e0e10', '#e8d4c0', '#ff9f43', '#4a3420', ['#ff7a5c', '#a8d06a', '#ffc65c', '#78a8d8', '#d890b8', '#6cc8b8']),
        pal('mono-steel', 'Mono Steel', '#0e0e10', '#d0d4dc', '#ffffff', '#383c48', ['#ff8a8a', '#a0e0a8', '#e8dc9a', '#9ab8f0', '#c8a8e8', '#9ae0e8'])
      ]
    },
    {
      id: 'deep-ocean', name: 'Deep Ocean', note: 'Dark teal and sea blue',
      ui: ui('#00080c', '#04121a', '#081b26', '#0e2a3a', '#123445', '#bfe0ea', '#6f9aaa', '#2ee6d6', '#3a8dff', { inp: '#000508' }),
      schemes: [
        pal('abyss', 'Abyss', '#00080c', '#c4e6ee', '#2ee6d6', '#0f4048', ['#ff7080', '#4df0a0', '#ffd878', '#4aa8ff', '#b890ff', '#2ee6d6']),
        pal('lagoon', 'Lagoon', '#04121a', '#d0f0f0', '#5cf0e0', '#175058', ['#ff8080', '#6af0b0', '#f8e088', '#5ab8f0', '#c0a0f8', '#5cf0e0']),
        pal('kelp', 'Kelp', '#031412', '#c8e8d8', '#8cf0a0', '#145040', ['#ff8a7a', '#8cf0a0', '#e8e080', '#6cc0e0', '#c8a0e0', '#6ce8d0']),
        pal('coral-reef', 'Coral Reef', '#00080c', '#e6eef0', '#ff8f7a', '#3a2c40', ['#ff7a6a', '#7aeab0', '#ffd080', '#6ab4f0', '#f090c8', '#5ce0e8'])
      ]
    },
    {
      id: 'ember-dusk', name: 'Ember Dusk', note: 'Warm dark with orange glow',
      ui: ui('#0a0504', '#120a08', '#1a0f0c', '#2a1812', '#3a2018', '#ead6cc', '#a8887a', '#ff7a45', '#ff3d6e', { inp: '#070302' }),
      schemes: [
        pal('ember', 'Ember', '#0a0504', '#f0dcd0', '#ff7a45', '#4a2418', ['#ff5c6c', '#a8e068', '#ffc65c', '#68a8f0', '#e080c8', '#5cd8d0']),
        pal('sandstone', 'Sandstone', '#120a08', '#e8d8c0', '#e8b878', '#44301c', ['#e8705c', '#a0c870', '#e8c060', '#7aa0c8', '#c890b0', '#70c0b0']),
        pal('rosewood', 'Rosewood', '#14080a', '#f0d8dc', '#ff6f91', '#4a1c2c', ['#ff6f7f', '#8ee0a0', '#ffd080', '#78a8f0', '#f090c8', '#6ad8d8']),
        pal('ash-gold', 'Ash Gold', '#0a0504', '#d8d0c4', '#ffd24d', '#403818', ['#f07a6a', '#a8d878', '#ffd24d', '#80a8d0', '#c898c8', '#78c8c0'])
      ]
    },
    {
      id: 'evergreen', name: 'Evergreen', note: 'Forest dark with fresh green',
      ui: ui('#030a05', '#07120a', '#0c1a10', '#14281a', '#1c3524', '#cfe6d4', '#7aa584', '#46f08a', '#2fb8d6', { inp: '#020703' }),
      schemes: [
        pal('evergreen', 'Evergreen', '#030a05', '#d4ecd8', '#46f08a', '#14503a', ['#ff7a7a', '#5cf08c', '#e8e070', '#5ab4f0', '#c898f0', '#46e0d0']),
        pal('moss', 'Moss', '#08120a', '#d0e0c4', '#b4e068', '#2c4418', ['#f07a68', '#a0e068', '#e8d868', '#78b0d8', '#c898c0', '#68d0b8']),
        pal('fern', 'Fern', '#031008', '#c8f0d4', '#6af0a0', '#10502c', ['#ff8a80', '#6af0a0', '#f0e888', '#68c0f0', '#d0a8f0', '#5ce8d8']),
        pal('pine-mist', 'Pine Mist', '#0a1410', '#dce8e4', '#a8e8d0', '#24443c', ['#f08078', '#88e0a8', '#e8dc90', '#78b8e0', '#c8a8e0', '#80e0d8'])
      ]
    },
    {
      id: 'violet-dusk', name: 'Violet Dusk', note: 'Deep purple with pink highlights',
      ui: ui('#06030d', '#0c0716', '#130b22', '#1d1233', '#2a1a47', '#d8cdf0', '#9385b8', '#c678ff', '#ff5fa2', { inp: '#04020a' }),
      schemes: [
        pal('violet', 'Violet', '#06030d', '#e0d4f8', '#c678ff', '#3a2068', ['#ff6f9f', '#7af0b0', '#ffd88a', '#7a9cff', '#d68aff', '#6ae0f0']),
        pal('orchid', 'Orchid', '#0c0716', '#ecd8f4', '#f08adf', '#4a2060', ['#ff7a9a', '#8aeab0', '#f8dc8a', '#8aa8f8', '#f08adf', '#7ae0f0']),
        pal('nebula', 'Nebula', '#060418', '#d8dcff', '#8a9cff', '#28307a', ['#ff7aa8', '#6ae8c0', '#ffe08a', '#6a8cff', '#c08aff', '#5ae0ff']),
        pal('plum-wine', 'Plum Wine', '#10060c', '#f0d8e0', '#ff6fa8', '#4a1c3a', ['#ff6f8f', '#98e0a0', '#f8d078', '#88a0e8', '#e890d0', '#78d8d8'])
      ]
    }
  ];

  const KEY = 'maroTheme', SKEY = id => 'maroScheme.' + id;
  const find = id => THEMES.find(t => t.id === id) || THEMES[0];
  const scheme = (th, id) => th.schemes.find(s => s.id === id) || th.schemes[0];
  const current = () => { let id = ''; try { id = localStorage.getItem(KEY) || ''; } catch {} const th = find(id); let sid = ''; try { sid = localStorage.getItem(SKEY(th.id)) || ''; } catch {} return { theme: th, scheme: scheme(th, sid) }; };
  const applyUi = th => { const r = document.documentElement.style; for (const [k, v] of Object.entries(th.ui)) r.setProperty('--' + k, v); };

  const api = { THEMES, find, scheme, current, applyUi, KEY, SKEY, mix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { window.MaroThemes = api; applyUi(current().theme); }
})();
