// 查找本机的 qlaude.exe（找不到时退而使用官方的 claude 命令）
// server.js 和安装程序都会用到
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

function where(name) {
  try {
    const out = execFileSync('where', [name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch { return []; }
}

function findClaudeExe() {
  const cands = [];
  if (process.env.CLAUDE_EXE) cands.push(process.env.CLAUDE_EXE);
  cands.push(...where('qlaude.exe'));
  const home = os.homedir();
  const la = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  cands.push(
    path.join(home, 'qlaude', 'qlaude.exe'),
    path.join(la, 'qlaude', 'qlaude.exe'),
    path.join(la, 'Programs', 'qlaude', 'qlaude.exe'),
    path.join(home, 'Desktop', 'qlaude', 'qlaude.exe'),
  );
  // 各个盘的根目录下的 qlaude 文件夹（例如 D:\qlaude\qlaude.exe）
  for (const d of 'CDEFGHIJKLMN') cands.push(d + ':\\qlaude\\qlaude.exe');
  for (const p of cands) { try { if (p && fs.statSync(p).isFile()) return p; } catch {} }
  // 官方 Claude Code
  const official = where('claude.exe')[0] || where('claude.cmd')[0] || where('claude')[0];
  return official || '';
}

// 配置里的路径是否可用：完整路径要存在；只写了命令名（如 claude）时要能在 PATH 里找到
function exeUsable(exe) {
  if (!exe) return false;
  if (/[\\/]/.test(exe)) { try { return fs.statSync(exe).isFile(); } catch { return false; } }
  return where(exe).length > 0 || where(exe + '.exe').length > 0 || where(exe + '.cmd').length > 0;
}

module.exports = { findClaudeExe, exeUsable };
