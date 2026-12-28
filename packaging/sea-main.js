// Claude Studio 单文件程序的入口（由 packaging/build.js 打包成 exe）
// 同一个 exe 有四种身份：
//   - 不在安装目录里运行          → 安装程序（打开安装界面）
//   - 在安装目录里运行（或 --app）→ 启动器：拉起后台服务并打开窗口
//   - --server                    → 后台服务
//   - --uninstall                 → 卸载
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn, execFile } = require('child_process');
const sea = require('node:sea');

const APP_NAME = 'Claude Studio';
const APP_VERSION = '__APP_VERSION__';
const EXE_NAME = 'Claude Studio.exe';
const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
// STUDIO_* 环境变量只用于测试（把安装位置、数据、快捷方式、注册表项都换到别处）
const INSTALL_DIR = process.env.STUDIO_INSTALL_DIR || path.join(LOCAL, 'Programs', APP_NAME);
const INSTALLED_EXE = path.join(INSTALL_DIR, EXE_NAME);
const DATA_DIR = process.env.STUDIO_DATA_DIR || path.join(ROAMING, APP_NAME);
const UNINSTALL_KEY = process.env.STUDIO_UNINSTALL_KEY || 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ClaudeStudio';
const SHORTCUT_DIR = process.env.STUDIO_SHORTCUT_DIR || '';
const APP_PORT = Number(process.env.STUDIO_PORT || 3789);

// 没有控制台窗口，出错时写日志
function logError(e) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.appendFileSync(path.join(DATA_DIR, 'error.log'), `[${new Date().toISOString()}] ${e && e.stack || e}\n`); } catch {}
}
process.on('uncaughtException', (e) => { logError(e); });

let exeVersion = APP_VERSION;
try { exeVersion = String(Math.floor(fs.statSync(process.execPath).mtimeMs)); } catch {}
globalThis.__STUDIO_SEA = {
  getAsset: (name) => sea.getAsset(name),
  dataDir: DATA_DIR,
  version: exeVersion,
  appVersion: APP_VERSION,
};

// ---------------- 内置模块（server.js / launch.js / find-exe.js） ----------------
const __defs = {/*__MODULES__*/};
const __cache = {};
function __load(name) {
  name = name.replace(/\.js$/, '');
  if (__cache[name]) return __cache[name].exports;
  const m = { exports: {} };
  __cache[name] = m;
  const req = (n) => (n.startsWith('./') ? __load(n) : require(n));
  __defs[name](m, m.exports, req, path.join(path.dirname(process.execPath), name.slice(2) + '.js'), path.dirname(process.execPath));
  return m.exports;
}

// ---------------- 小工具 ----------------
function ps(script, env = {}) {
  // 参数一律通过环境变量传给 PowerShell，避免引号转义问题
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + script],
      { windowsHide: true, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 120000 },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || '').trim() }));
  });
}
async function msgbox(text, buttons = 'OK', icon = 'Information') {
  const r = await ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($env:MB_TEXT, $env:MB_TITLE, $env:MB_BUTTONS, $env:MB_ICON)",
    { MB_TEXT: text, MB_TITLE: APP_NAME, MB_BUTTONS: buttons, MB_ICON: icon });
  return r.out;
}
function reg(args) {
  return new Promise((resolve) => execFile('reg', args, { windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
}
function appRequest(method, p) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: APP_PORT, path: '/' + p, method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {} }, (res) => {
      let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({}); } });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(1500, () => { req.destroy(); resolve(null); });
    req.end(method === 'POST' ? '{}' : undefined);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 结束正在运行的 Claude Studio 后台服务（覆盖 exe 前必须先停掉）
async function stopRunningApp() {
  const r = await appRequest('GET', 'api/ping?probe=1');
  if (!r) return { ok: true };
  if (r.busy) return { ok: false, error: 'Claude Studio 正在执行任务，请等它完成（或在程序里中断）后再试。' };
  await appRequest('POST', 'api/shutdown');
  for (let i = 0; i < 40 && (await appRequest('GET', 'api/ping?probe=1')); i++) await sleep(150);
  await sleep(1200); // 等进程真正退出、释放 exe
  return { ok: true };
}
// 关闭 Claude Studio 自己的窗口（它用独立的浏览器配置目录，不会影响用户平时用的 Edge）
async function closeAppWindows() {
  await ps("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:APP_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    { APP_PROFILE: path.join(DATA_DIR, '.browser-profile') });
  await sleep(800);
}
// 覆盖 exe；如果还被占用（正在运行的程序也允许改名），先把旧文件改名挪开
async function replaceExe(src, dst) {
  let lastErr;
  for (let i = 0; i < 6; i++) {
    try { fs.copyFileSync(src, dst); return null; } catch (e) { lastErr = e; await sleep(500); }
  }
  try {
    fs.renameSync(dst, dst + '.old-' + Date.now());
    fs.copyFileSync(src, dst);
    return null;
  } catch (e) { return lastErr || e; }
}
function cleanOldExes() {
  try { for (const f of fs.readdirSync(INSTALL_DIR)) if (/\.old-\d+$/.test(f)) try { fs.rmSync(path.join(INSTALL_DIR, f), { force: true }); } catch {} } catch {}
}
function findBrowser() {
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, LOCAL].filter(Boolean);
  for (const r of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) {
    for (const b of bases) { const p = path.join(b, r); if (fs.existsSync(p)) return p; }
  }
  return null;
}
async function installedVersion() {
  const out = await reg(['query', UNINSTALL_KEY, '/v', 'DisplayVersion']);
  const m = out && out.match(/DisplayVersion\s+REG_SZ\s+(.+)/);
  return m ? m[1].trim() : (fs.existsSync(INSTALLED_EXE) ? '未知版本' : null);
}

// ---------------- 安装 ----------------
async function doInstall({ exe, desktop = true }) {
  const stop = await stopRunningApp();
  if (!stop.ok) return stop;
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  if (path.resolve(process.execPath).toLowerCase() !== INSTALLED_EXE.toLowerCase()) {
    if (fs.existsSync(INSTALLED_EXE)) await closeAppWindows();
    const err = await replaceExe(process.execPath, INSTALLED_EXE);
    if (err) return { ok: false, error: '无法写入程序文件（Claude Studio 可能还在运行，请关闭它的窗口后重试）：' + err.message };
  }
  // 快捷方式：开始菜单 + 桌面（可选）
  const lnk = await ps(`
    $s = New-Object -ComObject WScript.Shell
    if ($env:LNK_ONLY) { $list = @((Join-Path $env:LNK_ONLY 'Claude Studio (开始菜单).lnk'), (Join-Path $env:LNK_ONLY 'Claude Studio.lnk')) } else {
      $list = @(Join-Path ([Environment]::GetFolderPath('Programs')) 'Claude Studio.lnk')
      if ($env:LNK_DESKTOP -eq '1') { $list += Join-Path ([Environment]::GetFolderPath('Desktop')) 'Claude Studio.lnk' }
    }
    foreach ($p in $list) { $l = $s.CreateShortcut($p); $l.TargetPath = $env:LNK_TARGET; $l.WorkingDirectory = $env:LNK_DIR; $l.IconLocation = $env:LNK_TARGET + ',0'; $l.Description = 'Claude Studio - Claude Code 图形界面'; $l.Save() }
  `, { LNK_TARGET: INSTALLED_EXE, LNK_DIR: INSTALL_DIR, LNK_DESKTOP: desktop ? '1' : '0', LNK_ONLY: SHORTCUT_DIR });
  // “应用和功能”里的卸载项
  let size = 0; try { size = Math.round(fs.statSync(INSTALLED_EXE).size / 1024); } catch {}
  const values = [
    ['DisplayName', 'REG_SZ', APP_NAME], ['DisplayVersion', 'REG_SZ', APP_VERSION], ['Publisher', 'REG_SZ', 'Claude Studio'],
    ['DisplayIcon', 'REG_SZ', INSTALLED_EXE + ',0'], ['InstallLocation', 'REG_SZ', INSTALL_DIR],
    ['UninstallString', 'REG_SZ', `"${INSTALLED_EXE}" --uninstall`], ['QuietUninstallString', 'REG_SZ', `"${INSTALLED_EXE}" --uninstall --quiet`],
    ['NoModify', 'REG_DWORD', '1'], ['NoRepair', 'REG_DWORD', '1'], ['EstimatedSize', 'REG_DWORD', String(size)],
  ];
  for (const [n, t, v] of values) await reg(['add', UNINSTALL_KEY, '/v', n, '/t', t, '/d', v, '/f']);
  // 写入 qlaude 路径（已有配置时只更新路径）
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const cfgFile = path.join(DATA_DIR, 'config.json');
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch {}
  if (exe) cfg.exe = exe;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  return { ok: true, shortcutWarning: lnk.ok ? '' : '快捷方式创建失败：' + lnk.err };
}
function launchInstalled() {
  spawn(INSTALLED_EXE, [], { cwd: INSTALL_DIR, detached: true, stdio: 'ignore' }).unref();
}

// 安装界面：本地起一个小网页，用 Edge 的应用模式打开
async function installerUI() {
  const findExe = __load('./find-exe');
  let lastPing = 0;
  const started = Date.now();
  const html = sea.getAsset('installer.html', 'utf8');
  const server = http.createServer(async (req, res) => {
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
    const body = () => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
    try {
      if (req.headers.host && !/^127\.0\.0\.1:/.test(req.headers.host)) { res.writeHead(403); return res.end(); }
      if (req.method === 'POST' && req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) { res.writeHead(403); return res.end(); }
      if (req.url === '/' || req.url.startsWith('/?')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html); }
      if (req.url === '/api/ping') { lastPing = Date.now(); return json({ ok: true }); }
      if (req.url === '/api/info') {
        return json({ version: APP_VERSION, installDir: INSTALL_DIR, installed: await installedVersion(), exe: findExe.findClaudeExe(), dataDir: DATA_DIR });
      }
      if (req.url === '/api/pick' && req.method === 'POST') {
        const r = await ps("Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.OpenFileDialog; $f.Title = '选择 qlaude.exe'; $f.Filter = 'qlaude / claude (*.exe;*.cmd)|*.exe;*.cmd|所有文件|*.*'; $o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; if ($f.ShowDialog($o) -eq 'OK') { Write-Output $f.FileName }");
        return json({ path: r.out });
      }
      if (req.url === '/api/install' && req.method === 'POST') return json(await doInstall(await body()));
      if (req.url === '/api/launch' && req.method === 'POST') { launchInstalled(); json({ ok: true }); setTimeout(() => process.exit(0), 1500); return; }
      if (req.url === '/api/quit' && req.method === 'POST') { json({ ok: true }); setTimeout(() => process.exit(0), 300); return; }
      res.writeHead(404); res.end();
    } catch (e) { logError(e); json({ ok: false, error: e.message }); }
  });
  server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}/`;
    if (process.env.STUDIO_SETUP_URL_FILE) { fs.writeFileSync(process.env.STUDIO_SETUP_URL_FILE, url); return; }
    const browser = findBrowser();
    if (!browser) { server.close(); return installerFallback(); }
    const profile = path.join(os.tmpdir(), 'claude-studio-setup');
    spawn(browser, [`--app=${url}`, `--user-data-dir=${profile}`, '--window-size=560,700', '--no-first-run', '--disable-features=Translate'], { detached: true, stdio: 'ignore' }).unref();
  });
  // 窗口关掉（没有心跳）后退出
  setInterval(() => {
    if ((lastPing && Date.now() - lastPing > 8000) || (!lastPing && Date.now() - started > 90000)) process.exit(0);
  }, 2000);
}
// 没有 Edge / Chrome 时：用对话框完成安装
async function installerFallback() {
  const findExe = __load('./find-exe');
  const exe = findExe.findClaudeExe();
  const yes = await msgbox(`将安装 ${APP_NAME} ${APP_VERSION} 到：\n${INSTALL_DIR}\n\n${exe ? '已找到 Claude 程序：' + exe : '没有找到 qlaude.exe，安装后请在设置里指定。'}\n\n继续安装吗？`, 'YesNo', 'Question');
  if (yes !== 'Yes') process.exit(0);
  const r = await doInstall({ exe, desktop: true });
  if (!r.ok) { await msgbox('安装失败：' + r.error, 'OK', 'Error'); process.exit(1); }
  await msgbox('安装完成！桌面和开始菜单里已经有 Claude Studio 了。', 'OK', 'Information');
  launchInstalled();
  setTimeout(() => process.exit(0), 1000);
}

// ---------------- 卸载 ----------------
async function uninstall(quiet) {
  if (!quiet && (await msgbox('确定要卸载 Claude Studio 吗？\n\n（Claude 的会话记录保存在 qlaude / Claude Code 自己的目录里，不会被删除）', 'YesNo', 'Question')) !== 'Yes') process.exit(0);
  const stop = await stopRunningApp();
  if (!stop.ok) { if (!quiet) await msgbox(stop.error, 'OK', 'Warning'); process.exit(1); }
  await closeAppWindows();
  await ps(`
    $dirs = if ($env:LNK_ONLY) { @($env:LNK_ONLY) } else { @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) }
    foreach ($p in ($dirs | ForEach-Object { Join-Path $_ 'Claude Studio.lnk'; Join-Path $_ 'Claude Studio (开始菜单).lnk' })) {
      if (Test-Path $p) { $l = (New-Object -ComObject WScript.Shell).CreateShortcut($p); if ($l.TargetPath -eq $env:APP_EXE) { Remove-Item $p -Force } }
    }
  `, { APP_EXE: INSTALLED_EXE, LNK_ONLY: SHORTCUT_DIR });
  await reg(['delete', UNINSTALL_KEY, '/f']);
  if (!quiet && (await msgbox('是否同时删除 Claude Studio 的设置（最近打开的文件夹、窗口布局等）？', 'YesNo', 'Question')) === 'Yes') {
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch {}
  }
  // exe 正在运行，没法删除自己：交给一个稍后执行的 cmd
  // 注意：本进程启动的子进程（以及它们再启动的进程）会继承 exe 的文件句柄，导致删不掉。
  // 所以通过 WMI 创建执行删除的进程——它由 WMI 服务创建，不继承任何句柄；路径直接写进编码后的脚本里。
  // （后台服务刚收到关闭指令，可能还要一两秒才退出，所以多试几次）
  const lit = "'" + INSTALL_DIR.replace(/'/g, "''") + "'";
  const inner = `$p = ${lit}; for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue; if (-not (Test-Path -LiteralPath $p)) { break } }`;
  const cmd = 'powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ' + Buffer.from(inner, 'utf16le').toString('base64');
  await ps('Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:RM_CMD } | Out-Null', { RM_CMD: cmd });
  if (!quiet) await msgbox('Claude Studio 已卸载。', 'OK', 'Information');
  process.exit(0);
}

// ---------------- 入口 ----------------
const args = process.argv.slice(2);
const isInstalledCopy = path.resolve(process.execPath).toLowerCase() === INSTALLED_EXE.toLowerCase();
if (args.includes('--server')) __load('./server');
else if (args.includes('--uninstall')) uninstall(args.includes('--quiet'));
else if (args.includes('--install-quiet')) doInstall({ exe: __load('./find-exe').findClaudeExe(), desktop: !args.includes('--no-desktop') }).then((r) => { if (!r.ok) logError(r.error); process.exit(r.ok ? 0 : 1); });
else if (isInstalledCopy || args.includes('--app')) { cleanOldExes(); __load('./launch'); }
else installerUI();
