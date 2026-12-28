// 启动器：确保后台服务在运行（且是最新版本），然后用 Edge/Chrome 的“应用模式”打开独立窗口
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// 打包版（单文件 exe）：后台服务就是 exe 自己（加 --server 参数），数据放在 %APPDATA%\Claude Studio
const SEA = globalThis.__STUDIO_SEA || null;
const DATA_DIR = SEA ? SEA.dataDir : __dirname;
const PORT = Number(process.env.STUDIO_PORT || 3789);
const URL = `http://127.0.0.1:${PORT}/`;
const SERVER_FILE = path.join(__dirname, 'server.js');

function request(method, p) {
  return new Promise((resolve) => {
    const req = http.request(URL + p, { method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {} }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch { resolve({ status: res.statusCode, json: {} }); } });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(800, () => { req.destroy(); resolve(null); });
    req.end();
  });
}
const ping = () => request('GET', 'api/ping?probe=1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
  for (const r of rel) for (const base of pf) {
    const p = path.join(base, r);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function startServer() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const log = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  const args = SEA ? ['--server', '--auto-exit'] : [SERVER_FILE, '--auto-exit'];
  const child = spawn(process.execPath, args, {
    cwd: DATA_DIR, detached: true, stdio: ['ignore', log, log], windowsHide: true,
  });
  child.unref();
}

async function main() {
  let r = await ping();
  const current = SEA ? SEA.version : String(Math.floor(fs.statSync(SERVER_FILE).mtimeMs));
  // 旧版本的后台服务仍在运行：如果它没在执行任务，就替换成新版本
  if (r && r.status === 200 && r.json.version !== current && !r.json.busy) {
    await request('POST', 'api/shutdown');
    for (let i = 0; i < 30 && (await ping()); i++) await sleep(150);
    r = null;
  }
  if (!r || r.status !== 200) {
    startServer();
    for (let i = 0; i < 60 && !(await ping()); i++) await sleep(150);
  }
  if (process.env.STUDIO_NO_BROWSER) return;
  const browser = findBrowser();
  const profile = path.join(DATA_DIR, '.browser-profile');
  if (browser) {
    spawn(browser, [`--app=${URL}`, `--user-data-dir=${profile}`, '--window-size=1440,900', '--no-first-run', '--disable-features=Translate'], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('cmd', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore' }).unref();
  }
}
main();
