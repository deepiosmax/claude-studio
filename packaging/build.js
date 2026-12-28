// 打包安装程序：node packaging/build.js [版本号]
// 产物：dist/Claude Studio 安装程序.exe（单文件，内置 Node 运行时，不需要另装 Node.js）
//       dist/Claude-Studio-<版本>.zip（同一个 exe 压缩后，方便发给别人）
// 原理：Node 的“单文件可执行程序”(SEA)。把 server.js / launch.js / find-exe.js 和网页文件塞进 node.exe 的副本，
//       再换上图标和版本信息，并把它改成 GUI 程序（启动时不弹黑色控制台窗口）。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VERSION = process.argv[2] || '1.0.0';
const WORK = path.join(os.tmpdir(), 'claude-studio-build');
const TOOLS = path.join(WORK, 'tools');
const DIST = path.join(ROOT, 'dist');
const OUT_EXE = path.join(DIST, 'Claude Studio 安装程序.exe');
const step = (s) => console.log('\n▶ ' + s);

fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(DIST, { recursive: true });

// 1. 构建工具（rcedit 换图标，postject 注入程序），装在临时目录，不污染项目
step('准备构建工具');
if (!fs.existsSync(path.join(TOOLS, 'node_modules', 'postject')) || !fs.existsSync(path.join(TOOLS, 'node_modules', 'rcedit'))) {
  fs.mkdirSync(TOOLS, { recursive: true });
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--prefix', TOOLS, '--no-audit', '--no-fund', 'postject@1.0.0-alpha.6', 'rcedit@4.0.1'], { stdio: 'inherit', shell: true });
}
const postject = require(path.join(TOOLS, 'node_modules', 'postject'));
const rceditMod = require(path.join(TOOLS, 'node_modules', 'rcedit'));
const rcedit = rceditMod.rcedit || rceditMod.default || rceditMod;

// 2. 把几个源文件打成一个入口脚本（SEA 的入口里只能 require 内置模块）
step('合并源文件');
let main = fs.readFileSync(path.join(__dirname, 'sea-main.js'), 'utf8');
const mods = ['server', 'launch', 'find-exe'].map((n) => {
  const code = fs.readFileSync(path.join(ROOT, n + '.js'), 'utf8');
  return `\n${JSON.stringify('./' + n)}: function (module, exports, require, __filename, __dirname) {\n${code}\n},`;
}).join('');
main = main.split('/*__MODULES__*/').join(mods).split('__APP_VERSION__').join(VERSION);
fs.writeFileSync(path.join(WORK, 'bundle.js'), main);
execFileSync(process.execPath, ['--check', path.join(WORK, 'bundle.js')]);

// 3. 资源：网页文件 + 安装界面
const assets = { 'installer.html': path.join(__dirname, 'installer.html') };
const walk = (dir, rel) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(full, r); else assets['public/' + r] = full;
  }
};
walk(path.join(ROOT, 'public'), '');
console.log('  资源文件 ' + Object.keys(assets).length + ' 个');

step('生成 SEA 数据');
const cfg = { main: path.join(WORK, 'bundle.js'), output: path.join(WORK, 'sea.blob'), disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false, assets };
fs.writeFileSync(path.join(WORK, 'sea-config.json'), JSON.stringify(cfg, null, 2));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(WORK, 'sea-config.json')], { stdio: 'inherit' });

(async () => {
  // 4. 复制 node.exe，去掉原来的数字签名（改动后签名会失效，留着反而显示“签名损坏”）
  step('复制 Node 运行时 ' + process.version);
  const exe = path.join(WORK, 'Claude Studio.exe');
  fs.copyFileSync(process.execPath, exe);
  stripSignature(exe);

  // 5. 图标和版本信息
  step('设置图标和版本信息');
  const v4 = (VERSION.split('.').concat(['0', '0', '0', '0'])).slice(0, 4).join('.');
  await rcedit(exe, {
    icon: path.join(__dirname, 'icon.ico'),
    'file-version': v4,
    'product-version': v4,
    'version-string': {
      FileDescription: 'Claude Studio',
      ProductName: 'Claude Studio',
      CompanyName: 'Claude Studio',
      LegalCopyright: 'Claude Studio · 基于 Node.js (MIT)',
      OriginalFilename: 'Claude Studio.exe',
      InternalName: 'Claude Studio',
    },
    'requested-execution-level': 'asInvoker',
  });

  // 6. 注入程序
  step('注入程序');
  await postject.inject(exe, 'NODE_SEA_BLOB', fs.readFileSync(path.join(WORK, 'sea.blob')), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2' });

  // 7. 改成 GUI 子系统：双击时不弹控制台窗口
  step('设置为窗口程序');
  setSubsystem(exe, 2);

  fs.copyFileSync(exe, OUT_EXE);
  const mb = (fs.statSync(OUT_EXE).size / 1048576).toFixed(1);
  console.log(`  ${OUT_EXE}（${mb} MB）`);

  // 8. 压缩一份，方便传给别人
  step('压缩');
  const zip = path.join(DIST, `Claude-Studio-${VERSION}.zip`);
  try { fs.rmSync(zip, { force: true }); } catch {}
  const doc = path.join(DIST, '使用说明.txt');
  fs.copyFileSync(path.join(__dirname, '使用说明.txt'), doc);
  execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Compress-Archive -LiteralPath @($env:SRC, $env:DOC) -DestinationPath $env:DST -CompressionLevel Optimal'],
    { env: { ...process.env, SRC: OUT_EXE, DOC: doc, DST: zip }, stdio: 'inherit' });
  console.log(`  ${zip}（${(fs.statSync(zip).size / 1048576).toFixed(1)} MB）`);
  console.log('\n✔ 完成');
})().catch((e) => { console.error(e); process.exit(1); });

function peOffsets(b) {
  const pe = b.readUInt32LE(0x3c);
  if (b.readUInt32LE(pe) !== 0x4550) throw new Error('不是 PE 文件');
  const opt = pe + 24;
  const magic = b.readUInt16LE(opt);
  const dataDir = opt + (magic === 0x20b ? 112 : 96);
  return { opt, dataDir };
}
function stripSignature(file) {
  let b = fs.readFileSync(file);
  const { dataDir } = peOffsets(b);
  const secEntry = dataDir + 4 * 8; // 第 5 项：证书表（这里的地址是文件偏移）
  const off = b.readUInt32LE(secEntry), size = b.readUInt32LE(secEntry + 4);
  if (!off || !size) return;
  b.writeUInt32LE(0, secEntry); b.writeUInt32LE(0, secEntry + 4);
  if (off + size >= b.length - 8) b = b.subarray(0, off);
  fs.writeFileSync(file, b);
  console.log(`  已移除原签名（${(size / 1024).toFixed(0)} KB）`);
}
function setSubsystem(file, sub) {
  const b = fs.readFileSync(file);
  const { opt } = peOffsets(b);
  b.writeUInt16LE(sub, opt + 68);
  fs.writeFileSync(file, b);
}
