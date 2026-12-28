// 生成 packaging/icon.ico：用无头 Edge 把 logo SVG 渲染成多种尺寸的 PNG，再打包成 ICO
// 用法：node packaging/make-icon.js
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const svg = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ea9a79"/><stop offset="1" stop-color="#c4613f"/></linearGradient></defs><rect x="${s <= 24 ? 0 : 1}" y="${s <= 24 ? 0 : 1}" width="${s <= 24 ? 32 : 30}" height="${s <= 24 ? 32 : 30}" rx="${s <= 24 ? 7 : 8}" fill="url(#g)"/><path d="M16 6.2l2.7 7.1 7.1 2.7-7.1 2.7L16 25.8l-2.7-7.1L6.2 16l7.1-2.7z" fill="#fff"/></svg>`;

function findEdge() {
  for (const b of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    const p = b && path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error('找不到 Edge');
}

(async () => {
  const port = 9400 + Math.floor(Math.random() * 300);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-icon-'));
  const edge = spawn(findEdge(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 50; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const pg = list.find((t) => t.type === 'page');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const waits = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; waits.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable');
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  const pngs = [];
  for (const s of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', { width: s, height: s, deviceScaleFactor: 1, mobile: false });
    const html = `<html><body style="margin:0;background:transparent">${svg(s)}</body></html>`;
    await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') });
    await new Promise((r) => setTimeout(r, 300));
    const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: s, height: s, scale: 1 } });
    pngs.push({ s, buf: Buffer.from(r.result.data, 'base64') });
  }
  ws.close(); edge.kill();
  // ICO：6 字节文件头 + 每个图像 16 字节目录项 + PNG 数据
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  const dirs = []; let offset = 6 + 16 * pngs.length;
  for (const { s, buf } of pngs) {
    const d = Buffer.alloc(16);
    d.writeUInt8(s >= 256 ? 0 : s, 0); d.writeUInt8(s >= 256 ? 0 : s, 1); d.writeUInt8(0, 2); d.writeUInt8(0, 3);
    d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(buf.length, 8); d.writeUInt32LE(offset, 12);
    offset += buf.length; dirs.push(d);
  }
  const out = path.join(__dirname, 'icon.ico');
  fs.writeFileSync(out, Buffer.concat([head, ...dirs, ...pngs.map((p) => p.buf)]));
  fs.writeFileSync(path.join(__dirname, 'icon-256.png'), pngs[pngs.length - 1].buf);
  console.log('已生成', out, pngs.map((p) => p.s + 'px').join(' '));
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(0); }, 800);
})();
