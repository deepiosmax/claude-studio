// Claude Studio — 本地 GUI 外壳，底层调用 Claude Code (qlaude.exe) 的 stream-json 无头模式
// 零依赖：只用 Node 内置模块
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const { findClaudeExe, exeUsable } = require('./find-exe');

// 打包成安装程序时（单文件 exe），网页文件从 exe 内嵌资源读取，配置等数据放在 %APPDATA%\Claude Studio
const SEA = globalThis.__STUDIO_SEA || null;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = SEA ? SEA.dataDir : ROOT;
const CONFIG_FILE = process.env.STUDIO_CONFIG || path.join(DATA_DIR, 'config.json');
const PORT = Number(process.env.STUDIO_PORT || 3789);
// 代码版本：server.js（打包版是 exe）的修改时间。启动器据此判断正在运行的后台服务是否需要更新
const SERVER_VERSION = SEA ? SEA.version : String(Math.floor(fs.statSync(__filename).mtimeMs));

// ---------------- 配置 ----------------
function defaultExe() {
  return findClaudeExe() || 'claude';
}
function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch {}
  return {
    exe: c.exe || defaultExe(),
    recent: Array.isArray(c.recent) ? c.recent : [],
    lastCwd: c.lastCwd || '',
    model: c.model || '',
    permissionMode: c.permissionMode || 'acceptEdits',
    effort: c.effort || '',
    pins: c.pins && typeof c.pins === 'object' ? c.pins : {},
  };
}
let config = loadConfig();
function saveConfig() {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}
function touchRecent(cwd) {
  config.recent = [cwd, ...config.recent.filter((r) => r.toLowerCase() !== cwd.toLowerCase())].slice(0, 12);
  config.lastCwd = cwd;
  saveConfig();
}

// ---------------- 工具函数 ----------------
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 50 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const s = Buffer.concat(chunks).toString('utf8');
      try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
const IMG_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon' };

function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}
function projectDirFor(cwd) {
  return path.join(claudeDir(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
}
// 粘贴 / 拖入的文件保存在这里（浏览器拿不到文件的真实路径时才需要上传），启动 Claude 时用 --add-dir 授权读取
const UPLOAD_DIR = process.env.STUDIO_UPLOADS || path.join(os.homedir(), '.claude-studio', 'uploads');
function cleanUploads() {
  // 清理 30 天前的上传
  const cutoff = Date.now() - 30 * 86400e3;
  let days = []; try { days = fs.readdirSync(UPLOAD_DIR); } catch { return; }
  for (const d of days) {
    const full = path.join(UPLOAD_DIR, d);
    try { if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { recursive: true, force: true }); } catch {}
  }
}
function saveUpload(name, buf) {
  const safe = path.basename(String(name || 'file')).replace(/[<>:"|?*\x00-\x1f]/g, '_').slice(0, 120) || 'file';
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(UPLOAD_DIR, day, crypto.randomBytes(4).toString('hex'));
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, safe);
  fs.writeFileSync(full, buf);
  return full;
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('文件太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
// 读取系统剪贴板里复制的文件（资源管理器里 Ctrl+C 的文件），拿到真实路径就不必上传一份副本
function clipboardFiles() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    const ps = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }';
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true, encoding: 'utf8', timeout: 6000 }, (err, stdout) => {
      resolve(err ? [] : String(stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
    });
  });
}
// 文件的基本信息：大小、是否文本；小的文本文件直接把内容带给模型
function fileInfo(p) {
  const st = fs.statSync(p);
  const info = { path: p, name: path.basename(p), size: st.size, dir: st.isDirectory() };
  if (info.dir) return info;
  const ext = path.extname(p).toLowerCase();
  if (IMG_MIME[ext]) { info.image = IMG_MIME[ext]; return info; }
  if (st.size <= 256 * 1024) {
    const buf = fs.readFileSync(p);
    if (!isBinary(buf)) { info.text = true; info.lines = buf.toString('utf8').split('\n').length; }
  }
  return info;
}

const IGNORED = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.idea', '.vs', 'target', '.cache']);

// ---------------- Agent 进程管理 ----------------
const agents = new Map(); // id -> agent

function createAgent({ cwd, model, permissionMode, resume, effort, fork }) {
  const id = crypto.randomUUID();
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-prompt-tool', 'stdio',
    '--allow-dangerously-skip-permissions',
  ];
  if (permissionMode) args.push('--permission-mode', permissionMode);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  if (resume) args.push('--resume', resume);
  if (resume && fork) args.push('--fork-session');
  try { fs.mkdirSync(UPLOAD_DIR, { recursive: true }); args.push('--add-dir', UPLOAD_DIR); } catch {}

  const exe = config.exe;
  const useShell = !/\.exe$/i.test(exe);
  // shell 模式下命令会被拼成一行，路径含空格时需要加引号
  const proc = spawn(useShell && /\s/.test(exe) && !/^".*"$/.test(exe) ? `"${exe}"` : exe, args, {
    cwd, shell: useShell, windowsHide: true,
    env: { ...process.env, CLAUDE_STUDIO: '1' },
  });

  const agent = {
    id, cwd, proc, events: [], seq: 0, clients: new Set(), alive: true,
    sessionId: resume || null, buf: '', pending: new Map(), busy: false,
    perms: new Map(), // 还没回答的权限 / 提问请求（切到别的会话再回来时要重新显示）
    lastActivity: Date.now(), busySince: 0, lastResult: 0, title: '',
  };
  agents.set(id, agent);

  const push = (msg) => {
    agent.seq++;
    const ev = { seq: agent.seq, msg };
    agent.events.push(ev);
    if (agent.events.length > 8000) agent.events.splice(0, agent.events.length - 8000);
    const line = `id: ${ev.seq}\ndata: ${JSON.stringify(msg)}\n\n`;
    for (const c of agent.clients) { try { c.write(line); } catch {} }
  };
  agent.push = push;

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    agent.buf += d;
    let i;
    while ((i = agent.buf.indexOf('\n')) >= 0) {
      const l = agent.buf.slice(0, i).trim();
      agent.buf = agent.buf.slice(i + 1);
      if (!l) continue;
      let m;
      try { m = JSON.parse(l); } catch { push({ type: 'studio', subtype: 'stdout', text: l }); continue; }
      if (m.session_id) agent.sessionId = m.session_id;
      if (m.type === 'control_response') {
        const rid = m.response && m.response.request_id;
        const p = rid && agent.pending.get(rid);
        if (p) { agent.pending.delete(rid); p(m.response); }
        // initialize 的回复里带有命令列表等信息，转发给前端
        if (rid && rid.startsWith('init-')) push({ type: 'studio', subtype: 'init_info', data: m.response.response });
        continue;
      }
      agent.lastActivity = Date.now();
      if (m.type === 'result') { agent.busy = false; agent.lastResult = Date.now(); agent.perms.clear(); }
      if (m.type === 'control_request' && m.request && m.request.subtype === 'can_use_tool') agent.perms.set(m.request_id, m);
      if (m.type === 'control_cancel_request') agent.perms.delete(m.request_id);
      push(m);
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (d) => push({ type: 'studio', subtype: 'stderr', text: d }));
  proc.stdin.on('error', () => {}); // 进程已退出时写入会触发 EPIPE，不能让它拖垮整个服务
  proc.on('error', (e) => {
    // 启动失败（如路径错误）时只会触发 error 而不会触发 exit，需要手动标记为已结束
    push({ type: 'studio', subtype: 'error', text: `无法启动 ${exe}: ${e.message}` });
    if (agent.alive && !proc.pid) {
      agent.alive = false; agent.busy = false;
      push({ type: 'studio', subtype: 'exit', code: -1 });
    }
  });
  proc.on('exit', (code) => {
    agent.alive = false;
    agent.busy = false;
    push({ type: 'studio', subtype: 'exit', code });
  });

  writeAgent(agent, { type: 'control_request', request_id: 'init-' + id, request: { subtype: 'initialize' } });
  return agent;
}

function writeAgent(agent, obj) {
  if (!agent.alive) return false;
  try { agent.proc.stdin.write(JSON.stringify(obj) + '\n'); return true; } catch { return false; }
}
function controlRequest(agent, request, timeout = 15000) {
  return new Promise((resolve) => {
    const rid = crypto.randomUUID();
    const t = setTimeout(() => { agent.pending.delete(rid); resolve({ subtype: 'error', error: 'timeout' }); }, timeout);
    agent.pending.set(rid, (r) => { clearTimeout(t); resolve(r); });
    if (!writeAgent(agent, { type: 'control_request', request_id: rid, request })) {
      clearTimeout(t); agent.pending.delete(rid); resolve({ subtype: 'error', error: 'agent not alive' });
    }
  });
}
function killAgent(agent) {
  if (!agent) return;
  agent.alive = false;
  try { agent.proc.stdin.end(); } catch {}
  const pid = agent.proc.pid;
  setTimeout(() => {
    if (agent.proc.exitCode === null && pid) {
      if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
      else try { agent.proc.kill('SIGKILL'); } catch {}
    }
  }, 1500);
}

function agentInfo(a) {
  return { id: a.id, cwd: a.cwd, sessionId: a.sessionId, busy: a.busy, perms: a.perms.size, seq: a.seq, busySince: a.busySince, lastResult: a.lastResult, lastActivity: a.lastActivity, title: a.title, viewers: a.clients.size };
}
// 没有窗口在看、也没在工作的 Claude 进程，闲置 20 分钟后关掉（会话本身还在，随时可以恢复）
setInterval(() => {
  for (const a of agents.values()) {
    if (a.alive && !a.busy && a.clients.size === 0 && Date.now() - a.lastActivity > 20 * 60e3) { killAgent(a); agents.delete(a.id); }
  }
}, 60e3);

// ---------------- 终端 ----------------
// 没有 node-pty（零依赖），所以用一个常驻的 PowerShell 进程，通过管道收发：
// 每条命令以 base64 传入再 Invoke-Expression（避免中文被控制台代码页弄乱，多行命令也能用），
// 命令结束时输出一个标记，带上退出码和当前目录。
const terms = new Map();
const TERM_MARK = '\u0001SD|';
const TERM_INIT = "$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8; " +
  "function global:__sd { param($ok) [Console]::Out.Write([char]1 + 'SD|' + $LASTEXITCODE + '|' + $ok + '|' + (Get-Location).Path + [char]1) }; __sd True\n";
function termSpawn(t) {
  const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
    cwd: t.cwd, windowsHide: true, env: { ...process.env, CLAUDE_STUDIO: '1', TERM: 'dumb' },
  });
  t.proc = proc; t.buf = ''; t.busy = true; t.alive = true;
  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', (d) => termOut(t, d));
  proc.stderr.on('data', (d) => termPush(t, { t: 'err', d }));
  proc.stdin.on('error', () => {});
  proc.on('error', (e) => termPush(t, { t: 'err', d: '无法启动 PowerShell：' + e.message + '\n' }));
  proc.on('exit', (code) => {
    if (t.proc !== proc) return; // 已经被重启替换
    t.alive = false; t.busy = false;
    termPush(t, { t: 'exit', code });
  });
  proc.stdin.write(TERM_INIT);
}
function termPush(t, ev) {
  ev.seq = ++t.seq;
  t.events.push(ev);
  t.size += (ev.d || '').length;
  while (t.events.length > 1 && (t.events.length > 6000 || t.size > 2e6)) t.size -= (t.events.shift().d || '').length;
  t.lastActivity = Date.now();
  const line = `id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const c of t.clients) { try { c.write(line); } catch {} }
}
function termOut(t, d) {
  t.buf += d;
  for (;;) {
    const i = t.buf.indexOf(TERM_MARK);
    if (i < 0) {
      // 末尾可能是半个标记，先留着
      const cut = t.buf.lastIndexOf('\u0001');
      const keep = cut >= 0 && cut > t.buf.length - 400 ? t.buf.slice(cut) : '';
      const out = keep ? t.buf.slice(0, cut) : t.buf;
      if (out) termPush(t, { t: 'out', d: out });
      t.buf = keep;
      return;
    }
    const j = t.buf.indexOf('\u0001', i + 1);
    if (j < 0) { if (i > 0) { termPush(t, { t: 'out', d: t.buf.slice(0, i) }); t.buf = t.buf.slice(i); } return; }
    if (i > 0) termPush(t, { t: 'out', d: t.buf.slice(0, i) });
    const [code, ok, ...cwd] = t.buf.slice(i + TERM_MARK.length, j).split('|');
    t.buf = t.buf.slice(j + 1);
    t.cwd = cwd.join('|') || t.cwd;
    t.busy = false;
    termPush(t, { t: 'done', code: code === '' ? null : Number(code), ok: ok === 'True', cwd: t.cwd });
  }
}
function termCreate(cwd) {
  const t = { id: crypto.randomUUID(), cwd, startCwd: cwd, events: [], seq: 0, size: 0, clients: new Set(), lastActivity: Date.now() };
  terms.set(t.id, t);
  termSpawn(t);
  return t;
}
function termRun(t, cmd) {
  if (!t.alive) { termSpawn(t); termPush(t, { t: 'info', d: '终端已重新启动\n' }); t.busy = false; }
  if (t.busy) { t.proc.stdin.write(cmd + '\n'); return true; } // 命令还在运行：当作给它的输入
  const b64 = Buffer.from(cmd, 'utf8').toString('base64');
  t.busy = true;
  // 以“点源”方式执行脚本块：变量、函数、cd 都留在当前会话；错误只显示一行消息（类似 PowerShell 7 的简洁视图）
  t.proc.stdin.write(`$global:LASTEXITCODE = $null; try { . ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))) 2>&1 | ForEach-Object { if ($_ -is [System.Management.Automation.ErrorRecord]) { [Console]::Error.WriteLine($_.ToString()) } else { $_ } } | Out-Host } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; [Console]::Error.WriteLine($e.Message) }; __sd $?\n`);
  return true;
}
function childPids(pid) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND Name<>'conhost.exe'" | ForEach-Object { $_.ProcessId }`], { windowsHide: true, timeout: 5000 }, (err, out) => {
      resolve(err ? [] : String(out).split(/\s+/).filter(Boolean).map(Number).filter((n) => n && n !== pid));
    });
  });
}
async function termInterrupt(t) {
  // 结束这个 PowerShell 启动的子进程；如果是 PowerShell 自己在跑（循环、Start-Sleep 等）就只能重启它
  const kids = t.proc && t.proc.pid ? await childPids(t.proc.pid) : [];
  const real = [];
  for (const k of kids) real.push(k);
  if (real.length) {
    await Promise.all(real.map((k) => new Promise((r) => execFile('taskkill', ['/pid', String(k), '/T', '/F'], { windowsHide: true }, () => r()))));
    termPush(t, { t: 'info', d: '^C 已结束正在运行的程序\n' });
    return 'killed';
  }
  if (!t.busy) return 'idle';
  const old = t.proc;
  t.cwd = t.cwd || t.startCwd;
  termSpawn(t);
  try { execFile('taskkill', ['/pid', String(old.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {}
  termPush(t, { t: 'info', d: '^C 已中断（终端已重启，之前定义的变量会丢失）\n' });
  return 'restarted';
}
function termKill(t) {
  t.alive = false;
  try { execFile('taskkill', ['/pid', String(t.proc.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {}
  terms.delete(t.id);
}
// 没有窗口连着、也没在运行命令的终端，闲置 2 小时后关掉
setInterval(() => {
  for (const t of terms.values()) if (t.clients.size === 0 && !t.busy && Date.now() - t.lastActivity > 2 * 3600e3) termKill(t);
}, 5 * 60e3);

// ---------------- 所有工作区的会话 ----------------
// ~/.claude/projects 下每个目录对应一个工作区，目录名不可逆，但每条记录里都带着 cwd 字段
function projectCwd(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m); } catch { return null; }
  for (const { f } of files.slice(0, 3)) {
    try {
      const fd = fs.openSync(path.join(dir, f), 'r');
      const b = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, b, 0, b.length, 0);
      fs.closeSync(fd);
      const m = b.slice(0, n).toString('utf8').match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      if (m) return JSON.parse('"' + m[1] + '"');
    } catch {}
  }
  return null;
}
function allSessions(perWs = 6) {
  const root = path.join(claudeDir(), 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(root, d.name)); } catch {}
  const byCwd = new Map();
  for (const d of dirs) {
    const cwd = projectCwd(d);
    if (!cwd || byCwd.has(cwd.toLowerCase())) continue;
    if (projectDirFor(cwd).toLowerCase() !== d.toLowerCase()) continue;
    byCwd.set(cwd.toLowerCase(), cwd);
  }
  for (const r of config.recent) if (!byCwd.has(r.toLowerCase())) byCwd.set(r.toLowerCase(), r);
  const out = [];
  for (const cwd of byCwd.values()) {
    const list = listSessions(cwd);
    if (!list.length) continue;
    let exists = false; try { exists = fs.statSync(cwd).isDirectory(); } catch {}
    out.push({ cwd, exists, total: list.length, latest: list[0].mtime, recentIndex: config.recent.findIndex((r) => r.toLowerCase() === cwd.toLowerCase()), items: list.slice(0, perWs) });
  }
  out.sort((a, b) => b.latest - a.latest);
  return out;
}

// ---------------- 会话历史 ----------------
function firstUserText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    for (const b of content) if (b && b.type === 'text' && b.text) return b.text;
  }
  return '';
}
function isNoiseText(t) {
  return !t || /^<(command-|local-command|system-reminder|bash-|user-prompt-submit)/.test(t.trim()) || t.startsWith('Caveat:');
}
function listSessions(cwd) {
  const dir = projectDirFor(cwd);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const out = [];
  for (const f of files) {
    const full = path.join(dir, f);
    let st; try { st = fs.statSync(full); } catch { continue; }
    let title = '', custom = '';
    try {
      const fd = fs.openSync(full, 'r');
      const len = Math.min(st.size, 256 * 1024);
      const b = Buffer.alloc(len);
      fs.readSync(fd, b, 0, len, 0);
      let text = b.toString('utf8');
      if (st.size > len) {
        // 重命名记录追加在文件末尾，大文件也要读一下尾部
        const tl = Math.min(st.size - len, 128 * 1024);
        const tb = Buffer.alloc(tl);
        fs.readSync(fd, tb, 0, tl, st.size - tl);
        text += '\n' + tb.toString('utf8').split('\n').slice(1).join('\n');
      }
      fs.closeSync(fd);
      for (const line of text.split('\n')) {
        if (!line) continue;
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.type === 'custom-title' && j.customTitle) custom = j.customTitle;
        if (j.type === 'summary' && j.summary && !custom) custom = j.summary;
        if (!title && j.type === 'user' && !j.isMeta && j.message) {
          const t = firstUserText(j.message.content);
          if (!isNoiseText(t)) title = t;
        }
      }
    } catch {}
    if (!title && !custom) continue;
    out.push({ id: f.slice(0, -6), title: (custom || title).slice(0, 120), mtime: st.mtimeMs, size: st.size });
  }
  const pins = config.pins[cwd.toLowerCase()] || [];
  for (const o of out) if (pins.includes(o.id)) o.pinned = true;
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 200);
}
function loadHistory(cwd, id) {
  if (!/^[\w-]+$/.test(id)) return [];
  const full = path.join(projectDirFor(cwd), id + '.jsonl');
  let text = '';
  try { text = fs.readFileSync(full, 'utf8'); } catch { return []; }
  const msgs = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type === 'system' && j.subtype === 'compact_boundary') {
      msgs.push({ type: 'system', subtype: 'compact_boundary', compact_metadata: j.compactMetadata || j.compact_metadata || null, timestamp: j.timestamp });
      continue;
    }
    if (j.type === 'user' && j.isCompactSummary && j.message) {
      msgs.push({ type: 'studio', subtype: 'compact_summary', text: firstUserText(j.message.content), timestamp: j.timestamp });
      continue;
    }
    if ((j.type === 'user' || j.type === 'assistant') && j.message && !j.isMeta) {
      if (j.type === 'user') {
        const c = j.message.content;
        if (typeof c === 'string' && isNoiseText(c)) continue;
      }
      msgs.push({ type: j.type, message: j.message, parent_tool_use_id: j.parent_tool_use_id || null, isSidechain: !!j.isSidechain, timestamp: j.timestamp, uuid: j.uuid });
    }
  }
  return msgs.filter((m) => !m.isSidechain);
}

// ---------------- 文件系统 ----------------
function listDir(p) {
  const ents = fs.readdirSync(p, { withFileTypes: true });
  const items = [];
  for (const e of ents) {
    if (e.name === '.' || e.name === '..') continue;
    const isDir = e.isDirectory();
    items.push({ name: e.name, path: path.join(p, e.name), dir: isDir, ignored: isDir && IGNORED.has(e.name) });
  }
  items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh') : a.dir ? -1 : 1));
  return items;
}
function isBinary(buf) {
  // 含 NUL 字节，或控制字符占比超过 10%，就当作二进制
  const n = Math.min(buf.length, 8000);
  let ctrl = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12 && b !== 27) ctrl++;
  }
  return n > 0 && ctrl / n > 0.1;
}
function fuzzyScore(str, q) {
  // 子序列匹配：连续命中、单词开头命中加分
  let si = 0, score = 0, streak = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    let found = false;
    while (si < str.length) {
      if (str[si] === c) {
        streak++;
        score += 1 + streak * 2 + (si === 0 || /[\\/._\- ]/.test(str[si - 1]) ? 4 : 0);
        si++; found = true; break;
      }
      streak = 0; si++;
    }
    if (!found) return -1;
  }
  return score - str.length * 0.05;
}
function searchFiles(root, q, limit = 80) {
  const ql = q.toLowerCase().replace(/\\/g, '/');
  const cands = [];
  const stack = [root];
  let visited = 0;
  while (stack.length && visited < 30000) {
    const d = stack.pop();
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      visited++;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!IGNORED.has(e.name) && e.name !== '.browser-profile') stack.push(full); continue; }
      const name = e.name.toLowerCase();
      const rel = path.relative(root, full).toLowerCase().replace(/\\/g, '/');
      let score;
      if (!ql) score = 0;
      else if (name === ql) score = 1000;
      else if (name.startsWith(ql)) score = 800 - name.length;
      else if (name.includes(ql)) score = 600 - name.length;
      else if (rel.includes(ql)) score = 400 - rel.length;
      else {
        const fn = fuzzyScore(name, ql);
        const fr = fn < 0 ? fuzzyScore(rel, ql) : -1;
        score = fn >= 0 ? 200 + fn : fr >= 0 ? 100 + fr : -1;
      }
      if (score >= 0) cands.push({ name: e.name, path: full, score });
    }
  }
  cands.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  return cands.slice(0, limit).map(({ name, path: p }) => ({ name, path: p }));
}
// 全文搜索：遍历工作区文本文件，返回匹配行
function grepFiles(root, query, { regex = false, caseSensitive = false, limit = 400 } = {}) {
  let re;
  try {
    re = regex ? new RegExp(query, caseSensitive ? 'g' : 'gi') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi');
  } catch (e) { return { error: '正则表达式有误：' + e.message, results: [] }; }
  const results = [];
  let total = 0, filesScanned = 0;
  const stack = [root];
  const deadline = Date.now() + 4000;
  while (stack.length && total < limit && Date.now() < deadline) {
    const d = stack.pop();
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!IGNORED.has(e.name) && !e.name.startsWith('.browser-profile')) stack.push(full); continue; }
      if (IMG_MIME[path.extname(e.name).toLowerCase()]) continue;
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.size > 1024 * 1024) continue;
      let buf; try { buf = fs.readFileSync(full); } catch { continue; }
      if (isBinary(buf)) continue;
      filesScanned++;
      const lines = buf.toString('utf8').split(/\r?\n/);
      const matches = [];
      for (let i = 0; i < lines.length && total < limit; i++) {
        re.lastIndex = 0;
        const m = re.exec(lines[i]);
        if (m) {
          const l = lines[i];
          const start = Math.max(0, m.index - 40);
          matches.push({ line: i + 1, col: m.index + 1, text: (start > 0 ? '…' : '') + l.slice(start, start + 200), mStart: m.index - start + (start > 0 ? 1 : 0), mLen: Math.max(1, m[0].length) });
          total++;
        }
      }
      if (matches.length) results.push({ path: full, matches });
      if (total >= limit) break;
    }
  }
  return { results, total, filesScanned, truncated: total >= limit };
}
// 删除到回收站（Windows），其他平台直接删除
function trash(p) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') { try { fs.rmSync(p, { recursive: true, force: true }); resolve(); } catch (e) { reject(e); } return; }
    const isDir = fs.statSync(p).isDirectory();
    const lit = p.replace(/'/g, "''");
    const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${isDir ? 'DeleteDirectory' : 'DeleteFile'}('${lit}', 'OnlyErrorDialogs', 'SendToRecycleBin')`;
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true }, (err, _o, stderr) => {
      if (err || fs.existsSync(p)) reject(new Error((stderr || (err && err.message) || '删除失败').trim()));
      else resolve();
    });
  });
}
function gitInfo(cwd) {
  const run = (args) => new Promise((resolve) => execFile('git', ['-c', 'core.quotepath=false', '-C', cwd, ...args], { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout)));
  return (async () => {
    // status 输出的路径相对于仓库根目录，而不是 cwd（工作区可能是仓库的子文件夹）
    const top = await run(['rev-parse', '--show-toplevel']);
    if (top === null) return { git: false };
    const root = path.resolve(top.trim());
    let realCwd = cwd; try { realCwd = fs.realpathSync.native(cwd); } catch {}
    const stdout = await run(['status', '--porcelain=v1', '--branch', '--', '.']);
    return new Promise((resolve) => {
      if (stdout === null) return resolve({ git: false });
      const lines = stdout.split('\n').filter(Boolean);
      const head = (lines.shift() || '').replace(/^## /, '');
      const branch = head.startsWith('No commits yet on ') ? head.slice(18) : head.split('...')[0];
      const files = {};
      for (const l of lines) {
        const st = l.slice(0, 2);
        let f = l.slice(3);
        if (f.includes(' -> ')) f = f.split(' -> ')[1];
        f = f.replace(/^"|"$/g, '');
        files[path.join(cwd, path.relative(realCwd, path.join(root, f)))] = st.includes('?') ? 'U' : st.includes('A') ? 'A' : st.includes('D') ? 'D' : 'M';
      }
      resolve({ git: true, branch, changed: lines.length, files });
    });
  })();
}
// 选择 qlaude.exe / claude.exe 的文件对话框
function pickExe() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('');
    const ps = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.OpenFileDialog; $f.Title = '选择 qlaude.exe'; $f.Filter = 'qlaude / claude (*.exe;*.cmd)|*.exe;*.cmd|所有文件|*.*'; $o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; if ($f.ShowDialog($o) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output $f.FileName }";
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: false, encoding: 'utf8' }, (err, stdout) => resolve((stdout || '').trim()));
  });
}
function pickFolder() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('');
    const ps = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = '选择工作区文件夹'; $f.ShowNewFolderButton = $true; $o = New-Object System.Windows.Forms.Form; $o.TopMost = $true; if ($f.ShowDialog($o) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output $f.SelectedPath }";
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: false, encoding: 'utf8' }, (err, stdout) => {
      resolve((stdout || '').trim());
    });
  });
}

// ---------------- HTTP 路由 ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  try {
    // 只允许本机访问
    const host = (req.headers.host || '').split(':')[0];
    if (!['127.0.0.1', 'localhost'].includes(host)) { res.writeHead(403); return res.end('forbidden'); }
    // 防止其他网页跨站调用本地接口（CSRF）：带 Origin 的请求必须来自本服务自己的页面；POST 必须是 JSON
    if (p.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin && origin !== `http://127.0.0.1:${PORT}` && origin !== `http://localhost:${PORT}`) { res.writeHead(403); return res.end('forbidden origin'); }
      // 上传接口收原始二进制：必须带上本服务自己的 Origin（跨站请求一定会带 Origin，上面已拦截）
      const rawOk = p === '/api/upload' && origin && /^application\/octet-stream/i.test(req.headers['content-type'] || '');
      if (req.method === 'POST' && !rawOk && !/^application\/json/i.test(req.headers['content-type'] || '')) { res.writeHead(415); return res.end('json required'); }
    }

    if (p === '/api/upload' && req.method === 'POST') {
      const buf = await readRaw(req, 100 * 1024 * 1024);
      const full = saveUpload(q.name, buf);
      return send(res, 200, fileInfo(full));
    }
    if (p === '/api/clipboard-files') {
      const out = [];
      for (const f of await clipboardFiles()) { try { out.push(fileInfo(f)); } catch {} }
      return send(res, 200, { items: out });
    }
    if (p === '/api/file-info' && req.method === 'POST') {
      const b = await readBody(req);
      const out = [];
      for (const f of b.paths || []) { try { out.push(fileInfo(path.resolve(f))); } catch {} }
      return send(res, 200, { items: out });
    }
    if (p === '/api/read-text' && req.method === 'POST') {
      // 发送前读取小文本附件的内容（随消息一起交给模型，省去一次工具调用）
      const b = await readBody(req);
      const st = fs.statSync(b.path);
      if (st.size > 256 * 1024) return send(res, 200, { tooLarge: true });
      const buf = fs.readFileSync(b.path);
      if (isBinary(buf)) return send(res, 200, { binary: true });
      return send(res, 200, { content: buf.toString('utf8') });
    }

    if (p === '/api/ping') {
      if (q.probe !== '1') lastPing = Date.now(); // 启动器的探测不算窗口心跳
      return send(res, 200, { ok: true, version: SERVER_VERSION, busy: [...agents.values()].some((a) => a.busy) });
    }
    if (p === '/api/shutdown' && req.method === 'POST') {
      send(res, 200, { ok: true });
      setTimeout(shutdown, 50);
      return;
    }
    if (p === '/api/config' && req.method === 'GET') {
      return send(res, 200, { ...config, exeOk: exeUsable(config.exe), home: os.homedir(), platform: process.platform, packaged: !!SEA, version: SEA ? SEA.appVersion : 'dev' });
    }
    if (p === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      for (const k of ['exe', 'model', 'permissionMode', 'effort']) if (typeof b[k] === 'string') config[k] = b[k];
      saveConfig();
      return send(res, 200, config);
    }
    if (p === '/api/workspace' && req.method === 'POST') {
      const b = await readBody(req);
      const cwd = path.resolve(b.cwd || '');
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return send(res, 400, { error: '文件夹不存在：' + cwd });
      touchRecent(cwd);
      return send(res, 200, { cwd });
    }
    if (p === '/api/pick-exe') {
      return send(res, 200, { path: await pickExe() });
    }
    if (p === '/api/find-exe') {
      return send(res, 200, { path: findClaudeExe() });
    }
    if (p === '/api/pick-folder') {
      return send(res, 200, { path: await pickFolder() });
    }
    if (p === '/api/tree') {
      return send(res, 200, { items: listDir(q.path) });
    }
    if (p === '/api/search-files') {
      return send(res, 200, { items: searchFiles(q.root, q.q || '') });
    }
    if (p === '/api/file' && req.method === 'GET') {
      const st = fs.statSync(q.path);
      if (/.pdf$/i.test(q.path)) return send(res, 200, { pdf: true, size: st.size });
      if (st.size > 5 * 1024 * 1024) return send(res, 200, { tooLarge: true, size: st.size });
      const ext = path.extname(q.path).toLowerCase();
      if (IMG_MIME[ext]) return send(res, 200, { image: true, mime: IMG_MIME[ext] });
      const buf = fs.readFileSync(q.path);
      if (isBinary(buf)) return send(res, 200, { binary: true, size: st.size });
      const text = buf.toString('utf8');
      return send(res, 200, { content: text, mtime: st.mtimeMs, eol: /\r\n/.test(text) ? 'crlf' : 'lf' });
    }
    if (p === '/api/raw') {
      const ext = path.extname(q.path).toLowerCase();
      if (!q.path || !fs.existsSync(q.path)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': IMG_MIME[ext] || (ext === '.pdf' ? 'application/pdf' : 'application/octet-stream') });
      // 没有 error 监听时读取失败会抛出未捕获异常并导致整个服务退出
      return fs.createReadStream(q.path).on('error', () => res.destroy()).pipe(res);
    }
    if (p === '/api/file' && req.method === 'POST') {
      const b = await readBody(req);
      // 冲突检测：文件在打开后被别人（例如 AI）改过，且用户未确认覆盖
      if (b.expectMtime && !b.force && fs.existsSync(b.path)) {
        const cur = fs.statSync(b.path).mtimeMs;
        if (cur > b.expectMtime + 1) return send(res, 409, { error: '文件已在外部被修改', conflict: true, mtime: cur });
      }
      // 保持原有的换行符风格（编辑器内部统一用 \n）
      const content = b.eol === 'crlf' ? String(b.content).replace(/\r?\n/g, '\r\n') : b.content;
      fs.writeFileSync(b.path, content, 'utf8');
      return send(res, 200, { ok: true, mtime: fs.statSync(b.path).mtimeMs });
    }
    if (p === '/api/open-external' && req.method === 'POST') {
      const b = await readBody(req);
      if (process.platform === 'win32') execFile('explorer.exe', ['/select,', b.path], () => {});
      return send(res, 200, { ok: true });
    }
    if (p === '/api/fs/new' && req.method === 'POST') {
      const b = await readBody(req);
      const target = path.join(b.dir, b.name);
      if (!b.name || /[<>:"|?*]/.test(b.name)) return send(res, 400, { error: '名称不合法' });
      if (fs.existsSync(target)) return send(res, 400, { error: '已存在同名文件或文件夹' });
      if (b.folder) fs.mkdirSync(target, { recursive: true });
      else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, ''); }
      return send(res, 200, { path: target });
    }
    if (p === '/api/fs/rename' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name || /[<>:"|?*\\/]/.test(b.name)) return send(res, 400, { error: '名称不合法' });
      const target = path.join(path.dirname(b.path), b.name);
      if (fs.existsSync(target) && target.toLowerCase() !== b.path.toLowerCase()) return send(res, 400, { error: '已存在同名文件或文件夹' });
      fs.renameSync(b.path, target);
      return send(res, 200, { path: target });
    }
    if (p === '/api/fs/delete' && req.method === 'POST') {
      const b = await readBody(req);
      await trash(b.path);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/grep') {
      if (!q.q) return send(res, 200, { results: [], total: 0 });
      return send(res, 200, grepFiles(q.root, q.q, { regex: q.regex === '1', caseSensitive: q.case === '1' }));
    }
    if (p === '/api/git') {
      return send(res, 200, await gitInfo(q.cwd));
    }
    if (p === '/api/sessions/all') {
      return send(res, 200, { workspaces: allSessions(Number(q.per) || 6) });
    }
    // ---- 终端 ----
    if (p === '/api/terms') {
      return send(res, 200, { items: [...terms.values()].map((t) => ({ id: t.id, cwd: t.cwd, busy: t.busy, alive: t.alive })) });
    }
    if (p === '/api/term/start' && req.method === 'POST') {
      const b = await readBody(req);
      let cwd = b.cwd; try { if (!cwd || !fs.statSync(cwd).isDirectory()) cwd = os.homedir(); } catch { cwd = os.homedir(); }
      const t = termCreate(cwd);
      return send(res, 200, { id: t.id, cwd: t.cwd });
    }
    if (p === '/api/term/events') {
      const t = terms.get(q.id);
      if (!t) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 1000\n\n');
      const since = Number(req.headers['last-event-id'] || q.since || 0);
      for (const ev of t.events) if (ev.seq > since) res.write(`id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`);
      t.clients.add(res);
      const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch {} }, 20000);
      req.on('close', () => { clearInterval(ka); t.clients.delete(res); });
      return;
    }
    if (p.startsWith('/api/term/') && req.method === 'POST') {
      const b = await readBody(req);
      const t = terms.get(b.id);
      if (!t) return send(res, 404, { error: '终端不存在' });
      const action = p.slice('/api/term/'.length);
      if (action === 'run') return send(res, 200, { ok: termRun(t, String(b.cmd || '')), busy: t.busy });
      if (action === 'interrupt') return send(res, 200, { result: await termInterrupt(t) });
      if (action === 'restart') { const old = t.proc; termSpawn(t); try { execFile('taskkill', ['/pid', String(old.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {} termPush(t, { t: 'info', d: '终端已重启\n' }); return send(res, 200, { ok: true }); }
      if (action === 'kill') { termKill(t); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'unknown action' });
    }
    if (p === '/api/sessions') {
      return send(res, 200, { items: listSessions(q.cwd) });
    }
    if (p === '/api/history') {
      return send(res, 200, { items: loadHistory(q.cwd, q.id) });
    }
    if (p === '/api/session/rename' && req.method === 'POST') {
      // 追加 Claude Code 自己的 custom-title 记录，命令行 /resume 里也能看到新标题
      const b = await readBody(req);
      if (!/^[\w-]+$/.test(b.id || '')) return send(res, 400, { error: 'bad id' });
      const title = String(b.title || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
      if (!title) return send(res, 400, { error: '标题不能为空' });
      const f = path.join(projectDirFor(b.cwd), b.id + '.jsonl');
      if (!fs.existsSync(f)) return send(res, 404, { error: '会话不存在' });
      let pre = '';
      try { const st = fs.statSync(f); const fd = fs.openSync(f, 'r'); const t = Buffer.alloc(1); fs.readSync(fd, t, 0, 1, st.size - 1); fs.closeSync(fd); if (t[0] !== 10) pre = '\n'; } catch {}
      fs.appendFileSync(f, pre + JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: b.id }) + '\n');
      return send(res, 200, { ok: true, title });
    }
    if (p === '/api/session/pin' && req.method === 'POST') {
      const b = await readBody(req);
      if (!/^[\w-]+$/.test(b.id || '')) return send(res, 400, { error: 'bad id' });
      const key = String(b.cwd || '').toLowerCase();
      const list = (config.pins[key] || []).filter((x) => x !== b.id);
      if (b.pin) list.unshift(b.id);
      if (list.length) config.pins[key] = list.slice(0, 50); else delete config.pins[key];
      saveConfig();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/session/delete' && req.method === 'POST') {
      const b = await readBody(req);
      if (!/^[\w-]+$/.test(b.id)) return send(res, 400, { error: 'bad id' });
      const f = path.join(projectDirFor(b.cwd), b.id + '.jsonl');
      fs.renameSync(f, f + '.deleted');
      return send(res, 200, { ok: true });
    }

    // ---- agent ----
    if (p === '/api/agent/start' && req.method === 'POST') {
      const b = await readBody(req);
      const a = createAgent({ cwd: b.cwd, model: b.model, permissionMode: b.permissionMode, resume: b.resume, effort: b.effort, fork: !!b.fork });
      return send(res, 200, { id: a.id });
    }
    if (p === '/api/agents') {
      // 所有还活着的 Claude 进程：会话列表用来显示“运行中 / 等待确认”，打开会话时用来重新接上
      return send(res, 200, { items: [...agents.values()].filter((a) => a.alive).map(agentInfo) });
    }
    if (p === '/api/agent/state') {
      const a = agents.get(q.id);
      if (!a) return send(res, 404, { error: 'agent not found' });
      return send(res, 200, { ...agentInfo(a), permRequests: [...a.perms.values()] });
    }
    if (p === '/api/agent/events') {
      const a = agents.get(q.id);
      if (!a) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 1000\n\n');
      const since = Number(req.headers['last-event-id'] || q.since || 0);
      for (const ev of a.events) if (ev.seq > since) res.write(`id: ${ev.seq}\ndata: ${JSON.stringify(ev.msg)}\n\n`);
      a.clients.add(res);
      const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch {} }, 20000);
      req.on('close', () => { clearInterval(ka); a.clients.delete(res); });
      return;
    }
    if (p.startsWith('/api/agent/') && req.method === 'POST') {
      const b = await readBody(req);
      const a = agents.get(b.id);
      if (!a) return send(res, 404, { error: 'agent not found' });
      const action = p.slice('/api/agent/'.length);
      if (action === 'send') {
        const content = [];
        for (const img of b.images || []) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } });
        content.push({ type: 'text', text: b.text });
        // 附件（文件列表 / 小文件内容）作为单独的文本块，历史记录里可以识别出来显示成附件卡片
        for (const t of b.extra || []) if (typeof t === 'string' && t) content.push({ type: 'text', text: t });
        const ok = writeAgent(a, { type: 'user', message: { role: 'user', content: content.length === 1 ? b.text : content }, parent_tool_use_id: null, session_id: a.sessionId || '' });
        if (ok) { a.busy = true; a.busySince = Date.now(); a.lastActivity = Date.now(); if (typeof b.title === 'string' && b.title) a.title = b.title.slice(0, 120); }
        return send(res, ok ? 200 : 409, { ok });
      }
      if (action === 'permission') {
        let response;
        if (b.allow) {
          response = { behavior: 'allow', updatedInput: b.updatedInput || {} };
          if (b.updatedPermissions) response.updatedPermissions = b.updatedPermissions;
        } else {
          response = { behavior: 'deny', message: b.message || '用户拒绝了这次操作' };
          if (b.interrupt) response.interrupt = true;
        }
        const ok = writeAgent(a, { type: 'control_response', response: { subtype: 'success', request_id: b.request_id, response } });
        a.perms.delete(b.request_id);
        a.push({ type: 'studio', subtype: 'permission_answered', request_id: b.request_id, allow: !!b.allow });
        return send(res, 200, { ok });
      }
      if (action === 'interrupt') return send(res, 200, await controlRequest(a, { subtype: 'interrupt' }));
      if (action === 'set-mode') return send(res, 200, await controlRequest(a, { subtype: 'set_permission_mode', mode: b.mode }));
      if (action === 'set-model') return send(res, 200, await controlRequest(a, { subtype: 'set_model', model: b.model || 'default' }));
      if (action === 'stop') { killAgent(a); agents.delete(a.id); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'unknown action' });
    }

    // ---- 静态文件 ----
    let fp = p === '/' ? '/index.html' : p;
    fp = path.normalize(path.join(PUBLIC, fp));
    if (!fp.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    const readStatic = SEA
      ? (f, cb) => { try { cb(null, Buffer.from(SEA.getAsset('public/' + path.relative(PUBLIC, f).split(path.sep).join('/')))); } catch (e) { cb(e); } }
      : fs.readFile;
    readStatic(fp, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

// 由启动器以 --auto-exit 启动时：窗口关闭（不再有心跳）约 1 分钟后自动退出
let lastPing = 0;
if (process.argv.includes('--auto-exit')) {
  setInterval(() => {
    if (lastPing && Date.now() - lastPing > 60000 && ![...agents.values()].some((a) => a.alive && a.busy)) { console.log('窗口已关闭，自动退出'); shutdown(); }
  }, 10000);
}

function shutdown() {
  for (const a of agents.values()) killAgent(a);
  for (const t of terms.values()) termKill(t);
  setTimeout(() => process.exit(0), 1800);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`端口 ${PORT} 已被占用（可能已经在运行）。`); process.exit(2); }
  throw e;
});
setTimeout(cleanUploads, 5000);
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Claude Studio 已启动: http://127.0.0.1:${PORT}`);
  console.log(`Claude 可执行文件: ${config.exe}`);
});
