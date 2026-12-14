const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'renderer', 'logo.svg'), 'utf8');
const sizes = [16, 24, 32, 48, 64, 128, 256];
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const pngs = [];
  const tmp = path.join(require('os').tmpdir(), 'logo_render.html');
  fs.writeFileSync(tmp, '<body style="margin:0;background:transparent;overflow:hidden">' + svg.replace('<svg ', '<svg style="width:100vw;height:100vh;display:block" ') + '</body>');
  const w = new BrowserWindow({ width: 256, height: 256, useContentSize: true, show: false, frame: false, transparent: true });
  await w.loadFile(tmp);
  for (const s of sizes) {
    w.setContentSize(s, s); await new Promise(r => setTimeout(r, 500));
    const img = await w.webContents.capturePage();
    pngs.push(img.resize({ width: s, height: s, quality: 'best' }).toPNG());
  }
  w.setContentSize(512, 512); await new Promise(r => setTimeout(r, 500));
  fs.writeFileSync(path.join(root, 'build', 'icon-512.png'), (await w.webContents.capturePage()).resize({ width: 512, height: 512, quality: 'best' }).toPNG()); // Linux icon
  w.destroy();
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), pngs[pngs.length - 1]);
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = 6 + 16 * sizes.length; const dir = [];
  sizes.forEach((s, i) => { const d = Buffer.alloc(16); d[0] = s % 256; d[1] = s % 256; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(pngs[i].length, 8); d.writeUInt32LE(off, 12); off += pngs[i].length; dir.push(d); });
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), Buffer.concat([head, ...dir, ...pngs]));
  app.quit();
});
