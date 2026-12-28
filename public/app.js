/* Claude Studio 前端 */
(() => {
  'use strict';
  // ================= 基础工具 =================
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = MD.esc;
  const h = (tag, attrs = {}, html) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
    }
    if (html !== undefined) el.innerHTML = html;
    return el;
  };
  const api = async (url, body) => {
    const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  const baseName = (p) => String(p).split(/[\\/]/).filter(Boolean).pop() || p;
  const dirName = (p) => String(p).replace(/[\\/][^\\/]*$/, '');
  const fmtTokens = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1) + 'k' : String(n));
  const fmtDur = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; };
  const clock = (d) => d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

  function hydrateIcons(root = document) {
    $$('[data-icon]', root).forEach((el) => {
      if (el.dataset.iconDone) return;
      const [n, s] = el.dataset.icon.split(':');
      el.innerHTML = ICON(n, +s || 16);
      el.dataset.iconDone = '1';
    });
  }
  function setIcon(el, name, size = 16) { el.innerHTML = ICON(name, size); }

  function toast(msg, type = 'info', ms = 2600, onClick) {
    const box = $('#toasts');
    const icon = type === 'ok' ? 'check' : type === 'err' ? 'alert' : type === 'warn' ? 'shield' : 'sparkles';
    const t = h('div', { class: 'toast ' + type + (onClick ? ' clickable' : '') }, ICON(icon, 16) + `<span>${esc(msg)}</span>`);
    if (onClick) t.addEventListener('click', () => { t.remove(); onClick(); });
    box.appendChild(t);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 200); }, ms);
  }
  async function copyText(text, label = '已复制') {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = h('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(label, 'ok', 1400);
  }
  function relTime(ms) {
    const d = new Date(ms), now = new Date();
    const diff = (now - d) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return clock(d);
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '昨天 ' + clock(d);
    return `${d.getMonth() + 1}月${d.getDate()}日` + (d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '');
  }

  // ================= 常量 =================
  const MODELS = [
    ['', '默认模型', '使用 Claude Code 的默认设置'],
    ['opus', 'Opus', '能力最强，适合复杂任务'],
    ['sonnet', 'Sonnet', '速度与能力均衡'],
    ['haiku', 'Haiku', '最快，适合简单任务'],
    ['claude-fable-5-2', 'Fable 5.2', ''],
  ];
  const MODES = [
    ['acceptEdits', '自动接受编辑', 'pencil', '改文件不用问，执行命令前会询问'],
    ['manual', '每步询问', 'hand', '每次调用工具都需要你确认'],
    ['auto', '智能自动', 'zap', '由 Claude Code 自行判断是否需要确认'],
    ['plan', '规划模式', 'map', '只读和规划，不修改任何东西'],
    ['bypassPermissions', '全部放行', 'unlock', '不经确认执行一切操作，谨慎使用'],
  ];
  const TOOL_META = {
    Bash: ['terminal', '运行命令', 't-cmd'], PowerShell: ['terminal', '运行命令', 't-cmd'],
    Read: ['eye', '读取', 't-read'], Write: ['filePlus', '写入', 't-edit'], Edit: ['pencil', '编辑', 't-edit'], MultiEdit: ['pencil', '编辑', 't-edit'], NotebookEdit: ['pencil', '编辑笔记本', 't-edit'],
    Glob: ['search', '查找文件', 't-search'], Grep: ['search', '搜索', 't-search'], LS: ['folder', '列目录', 't-search'],
    WebFetch: ['globe', '抓取网页', 't-web'], WebSearch: ['globe', '联网搜索', 't-web'],
    Task: ['bot', '子智能体', 't-agent'], Agent: ['bot', '子智能体', 't-agent'],
    TodoWrite: ['list', '任务清单', 't-todo'], Skill: ['sparkles', '技能', 't-todo'], ToolSearch: ['wrench', '加载工具', ''],
    AskUserQuestion: ['help', '提问', 't-todo'], ExitPlanMode: ['map', '计划', 't-todo'], EnterPlanMode: ['map', '进入规划', 't-todo'],
  };
  const toolMeta = (name) => {
    if (TOOL_META[name]) return TOOL_META[name];
    if (/^mcp__/.test(name)) { const parts = name.split('__'); return ['wrench', parts.slice(1).join(' · '), '']; }
    return ['wrench', name, ''];
  };

  // ================= 偏好 =================
  const PREF_KEY = 'prefs';
  const P = Object.assign({ theme: 'light', fontSize: 13.5, notify: true, expandThinking: false }, JSON.parse(localStorage.getItem(PREF_KEY) || '{}'));
  P.theme = localStorage.getItem('theme') || P.theme;
  const savePrefs = () => { localStorage.setItem(PREF_KEY, JSON.stringify(P)); localStorage.setItem('theme', P.theme); localStorage.setItem('fontSize', P.fontSize); };
  const mql = matchMedia('(prefers-color-scheme: light)');
  function applyTheme() {
    const t = P.theme === 'system' ? (mql.matches ? 'light' : 'dark') : P.theme;
    document.documentElement.dataset.theme = t;
    setIcon($('#theme-btn'), t === 'dark' ? 'moon' : 'sun', 16);
    $('#theme-btn').title = t === 'dark' ? '切换到浅色主题' : '切换到深色主题';
  }
  mql.addEventListener('change', () => { if (P.theme === 'system') applyTheme(); });
  function applyFont() { document.documentElement.style.setProperty('--fs', P.fontSize + 'px'); }
  function toggleTheme() {
    const cur = document.documentElement.dataset.theme;
    P.theme = cur === 'dark' ? 'light' : 'dark';
    savePrefs(); applyTheme();
  }

  // ================= 状态 =================
  const S = {
    cfg: {}, cwd: '', tabs: [], active: null,
    agent: null, es: null, busy: false, sessionId: null, resumeId: null,
    cards: new Map(), live: [], cost: 0, commands: JSON.parse(localStorage.getItem('commands') || 'null') || [{ name: 'compact', description: '压缩上下文' }, { name: 'init', description: '为项目生成 CLAUDE.md' }], images: [], files: [], imgReading: 0, seenUuids: new Set(),
    pendingPerms: new Map(), title: '', mode: 'acceptEdits', model: '',
    queue: [], usage: null, contextWindow: 0, gitFiles: {}, sessions: [],
    busySince: 0, turnTexts: [], needAiHead: true, log: [], touched: false, workLabel: '',
  };

  // ================= 通用菜单 =================
  let menuOwner = null;
  function openMenu(items, anchor, opts = {}) {
    const m = $('#ctx-menu');
    m.innerHTML = '';
    let firstInput = null;
    for (const it of items) {
      if (it === 'sep') { m.appendChild(h('div', { class: 'sep' })); continue; }
      if (it.header) { m.appendChild(h('div', { class: 'mh' }, esc(it.header))); continue; }
      if (it.el) { m.appendChild(it.el); if (it.el.tagName === 'INPUT') firstInput = firstInput || it.el; continue; }
      const row = h('div', { class: 'mi' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : '') + (it.sub ? ' two' : ''), title: it.title || '' });
      row.innerHTML = (it.check !== undefined ? `<span class="ck">${it.checked ? ICON('check', 14) : ''}</span>` : '') +
        (it.icon ? ICON(it.icon, 15) : '') + `<span class="ml">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>` +
        (it.desc ? `<span class="md2">${esc(it.desc)}</span>` : '') + (it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : '');
      row.addEventListener('click', (e) => { e.stopPropagation(); hideMenus(); it.onClick && it.onClick(); });
      m.appendChild(row);
    }
    m.style.width = opts.width ? opts.width + 'px' : '';
    m.classList.remove('hidden');
    const mw = m.offsetWidth, mh = m.offsetHeight;
    let x, y;
    if (anchor instanceof Element) {
      const b = anchor.getBoundingClientRect();
      x = opts.alignRight ? b.right - mw : b.left;
      y = opts.above ? b.top - mh - 6 : b.bottom + 6;
    } else { x = anchor.x; y = anchor.y; }
    x = Math.max(6, Math.min(x, innerWidth - mw - 6));
    if (y + mh > innerHeight - 6) y = Math.max(6, (anchor instanceof Element ? anchor.getBoundingClientRect().top - mh - 6 : innerHeight - mh - 6));
    m.style.left = x + 'px'; m.style.top = Math.max(6, y) + 'px';
    menuOwner = anchor;
    if (firstInput) setTimeout(() => firstInput.focus(), 0);
  }
  function hideMenus() { $('#ctx-menu').classList.add('hidden'); $('#ws-menu').classList.add('hidden'); menuOwner = null; }
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu')) hideMenus(); });
  window.addEventListener('blur', hideMenus);

  // ================= 弹窗 =================
  let modalResolve = null;
  function openModal({ title, body, buttons = [], cls = '', onOpen }) {
    return new Promise((resolve) => {
      closeModal(null);
      const box = $('#modal-box');
      box.className = 'modal ' + cls;
      box.innerHTML = `<div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn sm" data-close>${ICON('x', 16)}</button></div><div class="modal-body"></div><div class="modal-foot"></div>`;
      const b = $('.modal-body', box);
      if (typeof body === 'string') b.innerHTML = body; else if (body) b.appendChild(body);
      const foot = $('.modal-foot', box);
      if (!buttons.length) foot.remove();
      for (const bt of buttons) {
        const el = h('button', { class: 'btn' + (bt.primary ? ' primary' : '') + (bt.danger ? ' danger solid' : '') }, esc(bt.label));
        el.addEventListener('click', () => closeModal(typeof bt.value === 'function' ? bt.value() : bt.value));
        foot.appendChild(el);
      }
      $('[data-close]', box).addEventListener('click', () => closeModal(null));
      $('#modal').classList.remove('hidden');
      modalResolve = resolve;
      hydrateIcons(box);
      onOpen && onOpen(box);
    });
  }
  function closeModal(v) {
    if (!modalResolve) return;
    const r = modalResolve; modalResolve = null;
    $('#modal').classList.add('hidden');
    r(v);
  }
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(null); });
  function dialogPrompt(title, { value = '', placeholder = '', desc = '', okLabel = '确定', selectBase = false } = {}) {
    const body = h('div');
    if (desc) body.appendChild(h('p', {}, esc(desc)));
    const inp = h('input', { class: 'text-input', placeholder, spellcheck: 'false' });
    inp.value = value;
    body.appendChild(inp);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); closeModal(inp.value.trim() || null); } });
    return openModal({
      title, body, cls: 'sm',
      buttons: [{ label: '取消', value: null }, { label: okLabel, primary: true, value: () => inp.value.trim() || null }],
      onOpen: () => { inp.focus(); const dot = value.lastIndexOf('.'); if (selectBase && dot > 0) inp.setSelectionRange(0, dot); else inp.select(); },
    });
  }
  function dialogConfirm(title, msg, { danger = false, okLabel = '确定' } = {}) {
    return openModal({ title, cls: 'sm', body: `<p>${esc(msg)}</p>`, buttons: [{ label: '取消', value: false }, { label: okLabel, primary: !danger, danger, value: true }] }).then((v) => !!v);
  }

  // ================= 初始化 =================
  async function init() {
    hydrateIcons();
    applyTheme(); applyFont();
    S.cfg = await api('/api/config');
    setTimeout(checkExe, 0);
    S.mode = S.cfg.permissionMode || 'acceptEdits';
    S.model = S.cfg.model || '';
    renderPills();
    renderRecent();
    if (localStorage.getItem('noEditor') === '1') document.body.classList.add('no-editor');
    if (localStorage.getItem('noSidebar') === '1') document.body.classList.add('no-sidebar');
    const w = localStorage.getItem('chatWidth'); if (w) $('#chat').style.width = w;
    const sw = localStorage.getItem('sideWidth'); if (sw) $('#sidebar').style.width = sw;
    syncLayoutButtons();
    if (S.cfg.lastCwd) await openWorkspace(S.cfg.lastCwd, true);
    if (!S.cwd) { loadTree(); loadSessions(); }
    const hs = new URLSearchParams(location.hash.slice(1));
    if (hs.get('session') && S.cwd) await openSession({ id: hs.get('session'), title: hs.get('title') || '会话' });
    if (hs.get('file')) await openFile(hs.get('file'));
    updateStatus();
    updateSendBtn();
    $('#input').focus();
  }

  // ================= 工作区 =================
  async function openWorkspace(cwd, silent) {
    try {
      const dirty = S.tabs.filter((t) => t.dirty);
      if (!silent && dirty.length && !(await dialogConfirm('切换工作区', `有 ${dirty.length} 个文件尚未保存（${dirty.map((t) => baseName(t.path)).join('、')}），切换后修改会丢失，继续吗？`, { danger: true, okLabel: '不保存并切换' }))) return;
      const r = await api('/api/workspace', { cwd });
      S.cwd = r.cwd;
      S.cfg.recent = [r.cwd, ...(S.cfg.recent || []).filter((x) => x.toLowerCase() !== r.cwd.toLowerCase())];
      $('#ws-name').textContent = baseName(r.cwd);
      $('#ws-btn').title = r.cwd + '\n点击切换工作区';
      updateDocTitle();
      $('#ec-title').textContent = `在 ${baseName(r.cwd)} 中，想做点什么？`;
      await leaveChat();
      newChat();
      S.tabs = []; S.active = null; renderTabs(); renderEditor();
      expanded.clear();
      await loadTree();
      loadSessions();
      loadGit();
      renderRecent();
    } catch (e) { if (!silent) toast(e.message, 'err'); }
  }
  async function pickFolder() {
    toast('正在打开文件夹选择框…', 'info', 1800);
    const r = await api('/api/pick-folder');
    if (r.path) openWorkspace(r.path);
  }
  function renderRecent() {
    const el = $('#recent');
    const list = S.cfg.recent || [];
    el.innerHTML = list.length ? '<div class="h">最近打开</div>' : '';
    for (const r of list.slice(0, 5)) {
      el.appendChild(h('div', { class: 'rc', title: r, onclick: () => openWorkspace(r) }, `${ICON('folder', 16)}<span class="n">${esc(baseName(r))}</span><span class="p">${esc(r)}</span>`));
    }
  }
  function showWsMenu() {
    const inp = h('input', { placeholder: '输入路径后回车，如 D:\\project', spellcheck: 'false' });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && inp.value.trim()) { hideMenus(); openWorkspace(inp.value.trim()); } if (e.key === 'Escape') { e.stopPropagation(); hideMenus(); } });
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    const items = [{ icon: 'folderOpen', label: '浏览并打开文件夹…', onClick: pickFolder }, { el: inp }];
    if (S.cwd) items.push({ icon: 'external', label: '在资源管理器中打开当前文件夹', onClick: () => api('/api/open-external', { path: S.cwd }) });
    const rec = (S.cfg.recent || []).filter((r) => !S.cwd || r.toLowerCase() !== S.cwd.toLowerCase());
    if (rec.length) {
      items.push('sep', { header: '最近打开' });
      for (const r of rec.slice(0, 8)) items.push({ icon: 'folder', label: baseName(r), desc: r, title: r, onClick: () => openWorkspace(r) });
    }
    openMenu(items, $('#ws-btn'));
  }
  async function loadGit() {
    if (!S.cwd) { $('#git-chip').classList.add('hidden'); return; }
    const r = await api('/api/git?cwd=' + encodeURIComponent(S.cwd)).catch(() => ({ git: false }));
    if (!r.git) { $('#git-chip').classList.add('hidden'); S.gitFiles = {}; applyGitMarks(); return; }
    $('#git-chip').classList.remove('hidden');
    $('#git-branch').textContent = r.branch || 'HEAD';
    $('#git-changes').textContent = r.changed ? `●${r.changed}` : '';
    $('#git-chip').title = `Git 分支：${r.branch}` + (r.changed ? `\n${r.changed} 个文件有改动` : '\n工作区干净');
    S.gitFiles = {};
    for (const [k, v] of Object.entries(r.files || {})) S.gitFiles[k.toLowerCase()] = v;
    applyGitMarks();
  }
  function applyGitMarks() {
    const changed = Object.keys(S.gitFiles);
    $$('#tree .node.dir').forEach((n) => {
      const p = (n.dataset.path || '').toLowerCase() + '\\';
      n.classList.toggle('g-dir', changed.some((k) => k.startsWith(p)));
    });
    $$('#tree .node.file').forEach((n) => {
      const st = S.gitFiles[(n.dataset.path || '').toLowerCase()] || '';
      n.classList.remove('g-M', 'g-U', 'g-A', 'g-D');
      const g = $('.git', n);
      if (g) { g.textContent = st; g.className = 'git ' + st; }
      if (st) n.classList.add('g-' + st);
    });
  }
  function updateDocTitle() {
    document.title = (S.busy ? '● ' : '') + (S.cwd ? baseName(S.cwd) + ' — ' : '') + 'Claude Studio';
  }

  // ================= 文件树 =================
  const expanded = new Set();
  async function loadTree() {
    const tree = $('#tree');
    const st = tree.scrollTop;
    if (!S.cwd) {
      tree.innerHTML = `<div class="empty-note">尚未打开文件夹<br><button class="btn sm primary" id="tree-open">${ICON('folderOpen', 14)}打开文件夹</button></div>`;
      $('#tree-open').addEventListener('click', pickFolder);
      return;
    }
    const frag = h('div');
    await renderDir(frag, S.cwd, 0);
    tree.innerHTML = '';
    while (frag.firstChild) tree.appendChild(frag.firstChild);
    if (!tree.children.length) tree.innerHTML = '<div class="empty-note">文件夹是空的</div>';
    tree.scrollTop = st;
    applyGitMarks();
    markSelected();
  }
  async function renderDir(container, dir, depth) {
    let items;
    try { items = (await api('/api/tree?path=' + encodeURIComponent(dir))).items; } catch (e) { container.appendChild(h('div', { class: 'empty-note' }, esc(e.message))); return; }
    for (const it of items) {
      if (it.name === '.browser-profile' || it.name === '.git') continue;
      const node = h('div', { class: 'node ' + (it.dir ? 'dir' : 'file') + (it.ignored ? ' ignored' : ''), title: it.path, 'data-path': it.path, draggable: 'true' });
      node.style.paddingLeft = 6 + depth * 14 + 'px';
      node.innerHTML = it.dir
        ? `<span class="tw">${ICON('chevR', 14)}</span><span class="fold">${ICON('folder', 15)}</span><span class="nm">${esc(it.name)}</span>`
        : `<span class="tw"></span>${FILE_BADGE(it.name)}<span class="nm">${esc(it.name)}</span><span class="git"></span>`;
      container.appendChild(node);
      node.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-studio-path', it.path); e.dataTransfer.effectAllowed = 'copy'; });
      node.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); treeMenu(it, e); });
      if (it.dir) {
        const kids = h('div');
        container.appendChild(kids);
        const toggle = async () => {
          if (node._busy) return;
          node._busy = true;
          try { await doToggle(); } finally { node._busy = false; }
        };
        const doToggle = async () => {
          const tw = $('.tw', node);
          if (expanded.has(it.path)) { expanded.delete(it.path); kids.innerHTML = ''; tw.classList.remove('open'); setIcon($('.fold', node), 'folder', 15); }
          else { expanded.add(it.path); tw.classList.add('open'); setIcon($('.fold', node), 'folderOpen', 15); await renderDir(kids, it.path, depth + 1); applyGitMarks(); markSelected(); }
        };
        node._toggle = toggle;
        node.addEventListener('click', toggle);
        if (expanded.has(it.path)) { expanded.delete(it.path); await toggle(); }
      } else {
        node.addEventListener('click', () => openFile(it.path));
      }
    }
  }
  function markSelected() {
    const p = S.active ? S.active.path.toLowerCase() : '';
    $$('#tree .node').forEach((n) => n.classList.toggle('selected', (n.dataset.path || '').toLowerCase() === p));
  }
  $('#tree').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.node') || !S.cwd) return;
    e.preventDefault();
    openMenu([
      { icon: 'filePlus', label: '新建文件', onClick: () => newEntry(S.cwd, false) },
      { icon: 'folderPlus', label: '新建文件夹', onClick: () => newEntry(S.cwd, true) },
      'sep',
      { icon: 'refresh', label: '刷新', onClick: loadTree },
      { icon: 'external', label: '在资源管理器中打开', onClick: () => api('/api/open-external', { path: S.cwd }) },
    ], { x: e.clientX, y: e.clientY });
  });
  function treeMenu(it, e) {
    const parent = it.dir ? it.path : dirName(it.path);
    const items = [];
    if (!it.dir) items.push({ icon: 'file', label: '打开', onClick: () => openFile(it.path) });
    items.push({ icon: 'at', label: '在对话中引用', onClick: () => insertMention(it.path) });
    items.push('sep');
    items.push({ icon: 'filePlus', label: '新建文件', onClick: () => newEntry(parent, false) });
    items.push({ icon: 'folderPlus', label: '新建文件夹', onClick: () => newEntry(parent, true) });
    items.push('sep');
    items.push({ icon: 'copy', label: '复制路径', onClick: () => copyText(it.path, '已复制路径') });
    items.push({ icon: 'copy', label: '复制相对路径', onClick: () => copyText(relPath(it.path), '已复制相对路径') });
    items.push({ icon: 'external', label: '在资源管理器中显示', onClick: () => api('/api/open-external', { path: it.path }) });
    items.push('sep');
    items.push({ icon: 'pencil', label: '重命名…', onClick: () => renameEntry(it) });
    items.push({ icon: 'trash', label: '删除', danger: true, onClick: () => deleteEntry(it) });
    openMenu(items, { x: e.clientX, y: e.clientY });
  }
  async function newEntry(dir, folder) {
    const name = await dialogPrompt(folder ? '新建文件夹' : '新建文件', { placeholder: folder ? '文件夹名称' : '文件名，如 src/utils.js', desc: '位置：' + (relPath(dir) || baseName(dir)), okLabel: '创建' });
    if (!name) return;
    try {
      const r = await api('/api/fs/new', { dir, name, folder });
      expanded.add(dir);
      let d = dirName(r.path);
      while (d.length > S.cwd.length) { expanded.add(d); d = dirName(d); }
      await loadTree();
      loadGit();
      if (!folder) openFile(r.path);
      toast(`已创建 ${name}`, 'ok', 1400);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function renameEntry(it) {
    const name = await dialogPrompt('重命名', { value: it.name, selectBase: !it.dir, okLabel: '重命名' });
    if (!name || name === it.name) return;
    try {
      const r = await api('/api/fs/rename', { path: it.path, name });
      const lo = it.path.toLowerCase();
      for (const t of S.tabs) {
        const tl = t.path.toLowerCase();
        if (tl === lo || tl.startsWith(lo + '\\') || tl.startsWith(lo + '/')) t.path = r.path + t.path.slice(it.path.length);
      }
      if (expanded.has(it.path)) { expanded.delete(it.path); expanded.add(r.path); }
      renderTabs(); renderEditor();
      await loadTree(); loadGit();
    } catch (e) { toast(e.message, 'err'); }
  }
  async function deleteEntry(it) {
    if (!(await dialogConfirm('删除' + (it.dir ? '文件夹' : '文件'), `确定把「${it.name}」移到回收站吗？`, { danger: true, okLabel: '移到回收站' }))) return;
    try {
      await api('/api/fs/delete', { path: it.path });
      const lo = it.path.toLowerCase();
      S.tabs = S.tabs.filter((t) => { const tl = t.path.toLowerCase(); return !(tl === lo || tl.startsWith(lo + '\\')); });
      if (S.active && !S.tabs.includes(S.active)) S.active = S.tabs[S.tabs.length - 1] || null;
      renderTabs(); renderEditor();
      await loadTree(); loadGit();
      toast(`已将 ${it.name} 移到回收站`, 'ok');
    } catch (e) { toast('删除失败：' + e.message, 'err'); }
  }

  let searchT;
  $('#file-search').addEventListener('input', (e) => {
    clearTimeout(searchT);
    const q = e.target.value.trim();
    searchT = setTimeout(async () => {
      if (!q) return loadTree();
      if (!S.cwd) return;
      const r = await api(`/api/search-files?root=${encodeURIComponent(S.cwd)}&q=${encodeURIComponent(q)}`);
      const tree = $('#tree');
      tree.innerHTML = r.items.length ? '' : '<div class="empty-note">没有匹配的文件</div>';
      for (const it of r.items) {
        const rel = relPath(dirName(it.path));
        const node = h('div', { class: 'node file result', title: it.path, 'data-path': it.path, draggable: 'true' }, `<span class="tw"></span>${FILE_BADGE(it.name)}<span class="nm" style="flex:0 1 auto">${esc(it.name)}</span><span class="sub">${esc(rel)}</span><span class="spacer"></span><span class="git"></span>`);
        node.style.paddingLeft = '6px';
        node.addEventListener('click', () => openFile(it.path));
        node.addEventListener('dragstart', (ev) => ev.dataTransfer.setData('text/x-studio-path', it.path));
        node.addEventListener('contextmenu', (ev) => { ev.preventDefault(); treeMenu({ ...it, dir: false }, ev); });
        tree.appendChild(node);
      }
      applyGitMarks();
    }, 180);
  });
  $('#file-search').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; loadTree(); } });
  const relPath = (p) => {
    if (!S.cwd) return p;
    const c = S.cwd.replace(/[\\/]+$/, '');
    const pl = p.toLowerCase(), cl = c.toLowerCase();
    if (pl === cl) return '';
    return pl.startsWith(cl) && /[\\/]/.test(p[c.length]) ? p.slice(c.length + 1) : p;
  };
  // 统一成 Windows 风格的绝对路径，并折叠 . 和 .. 段，保证同一个文件只有一种写法
  const normPath = (p) => {
    p = String(p).replace(/\//g, '\\');
    const unc = p.startsWith('\\\\');
    const parts = [];
    for (const seg of p.split('\\')) {
      if (seg === '.' || (seg === '' && parts.length)) continue;
      if (seg === '..' && parts.length > 1) { parts.pop(); continue; }
      parts.push(seg);
    }
    let out = parts.join('\\');
    if (/^[a-z]:/.test(out)) out = out[0].toUpperCase() + out.slice(1);
    return unc ? '\\' + out : out;
  };
  const absPath = (p) => normPath(/^[A-Za-z]:[\\/]|^\/|^\\\\/.test(p) ? p : S.cwd.replace(/[\\/]$/, '') + '\\' + p);

  // ================= 全文搜索 =================
  const grepOpts = { case: false, regex: false };
  let grepSeq = 0;
  async function runGrep() {
    const q = $('#grep-input').value;
    const sum = $('#grep-summary'), box = $('#grep-results');
    if (!q.trim()) { sum.textContent = ''; box.innerHTML = ''; return; }
    if (!S.cwd) { sum.textContent = '请先打开一个文件夹'; return; }
    const seq = ++grepSeq;
    sum.textContent = '搜索中…';
    const r = await api(`/api/grep?root=${encodeURIComponent(S.cwd)}&q=${encodeURIComponent(q)}&case=${grepOpts.case ? 1 : 0}&regex=${grepOpts.regex ? 1 : 0}`).catch((e) => ({ error: e.message, results: [] }));
    if (seq !== grepSeq) return;
    box.innerHTML = '';
    if (r.error) { sum.textContent = r.error; return; }
    sum.textContent = r.total ? `${r.total} 个结果，位于 ${r.results.length} 个文件${r.truncated ? '（结果较多，仅显示部分）' : ''}` : '没有找到结果';
    for (const f of r.results) {
      const file = h('div', { class: 'grep-file' });
      const head = h('div', { class: 'grep-fh', title: f.path }, `<span class="tw">${ICON('chevD', 14)}</span>${FILE_BADGE(baseName(f.path))}<span class="nm">${esc(baseName(f.path))}</span><span class="rel">${esc(relPath(dirName(f.path)))}</span><span class="cnt">${f.matches.length}</span>`);
      head.addEventListener('click', () => file.classList.toggle('collapsed'));
      const lines = h('div', { class: 'grep-lines' });
      for (const m of f.matches) {
        const t = m.text;
        const html = esc(t.slice(0, m.mStart)) + '<mark>' + esc(t.slice(m.mStart, m.mStart + m.mLen)) + '</mark>' + esc(t.slice(m.mStart + m.mLen));
        const ln = h('div', { class: 'grep-line', title: `${relPath(f.path)}:${m.line}` }, `<span class="ln">${m.line}</span><span class="tx">${html}</span>`);
        ln.addEventListener('click', () => openFile(f.path, { line: m.line, col: m.col, len: m.mLen }));
        lines.appendChild(ln);
      }
      file.append(head, lines);
      box.appendChild(file);
    }
  }
  $('#grep-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) runGrep(); if (e.key === 'Escape') { e.target.value = ''; runGrep(); } });
  let grepT;
  $('#grep-input').addEventListener('input', () => { clearTimeout(grepT); grepT = setTimeout(runGrep, 450); });
  for (const k of ['case', 'regex']) {
    $('#grep-' + k).addEventListener('click', (e) => { grepOpts[k] = !grepOpts[k]; e.currentTarget.classList.toggle('on', grepOpts[k]); runGrep(); });
  }
  $('#grep-clear').addEventListener('click', () => { $('#grep-input').value = ''; runGrep(); $('#grep-input').focus(); });

  // ================= 编辑器 =================
  const HL_LIMIT = 400000;
  async function openFile(p, opts = {}) {
    p = absPath(p.replace(/:\d+(:\d+)?$/, ''));
    if (document.body.classList.contains('no-editor')) toggleEditor(true);
    let tab = S.tabs.find((t) => t.path.toLowerCase() === p.toLowerCase());
    if (!tab) {
      let r;
      try { r = await api('/api/file?path=' + encodeURIComponent(p)); } catch (e) { toast('无法打开：' + e.message, 'err'); return; }
      tab = S.tabs.find((t) => t.path.toLowerCase() === p.toLowerCase());
      if (!tab) {
        tab = { path: p, ...r, dirty: false, preview: /\.md$/i.test(p) && !opts.line };
        S.tabs.push(tab);
      }
    } else if (opts.reload && !tab.dirty) {
      try { Object.assign(tab, await api('/api/file?path=' + encodeURIComponent(p))); } catch {}
    }
    if (opts.line) tab.preview = false;
    S.active = tab;
    renderTabs();
    renderEditor(opts);
    markSelected();
  }
  function renderTabs() {
    const el = $('#tabs');
    el.innerHTML = '';
    for (const t of S.tabs) {
      const tab = h('div', { class: 'tab' + (t === S.active ? ' active' : '') + (t.dirty ? ' dirty' : ''), title: t.path },
        `${FILE_BADGE(baseName(t.path))}<span class="nm">${esc(baseName(t.path))}</span><button class="x" title="关闭">${ICON('x', 13)}</button>`);
      tab.addEventListener('click', () => { S.active = t; renderTabs(); renderEditor(); markSelected(); });
      tab.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(t); });
      tab.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openMenu([
          { icon: 'x', label: '关闭', onClick: () => closeTab(t) },
          { icon: 'x', label: '关闭其他', onClick: async () => { for (const o of S.tabs.slice()) if (o !== t) await closeTab(o); } },
          { icon: 'x', label: '全部关闭', onClick: async () => { for (const o of S.tabs.slice()) await closeTab(o); } },
          'sep',
          { icon: 'at', label: '在对话中引用', onClick: () => insertMention(t.path) },
          { icon: 'copy', label: '复制路径', onClick: () => copyText(t.path, '已复制路径') },
          { icon: 'external', label: '在资源管理器中显示', onClick: () => api('/api/open-external', { path: t.path }) },
        ], { x: e.clientX, y: e.clientY });
      });
      $('.x', tab).addEventListener('click', (e) => { e.stopPropagation(); closeTab(t); });
      el.appendChild(tab);
    }
    const act = $('.tab.active', el);
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function closeTab(t) {
    if (t.dirty && !(await dialogConfirm('关闭文件', `${baseName(t.path)} 尚未保存，确定关闭吗？`, { danger: true, okLabel: '不保存并关闭' }))) return;
    const i = S.tabs.indexOf(t);
    if (i < 0) return;
    S.tabs.splice(i, 1);
    if (S.active === t) S.active = S.tabs[i] || S.tabs[i - 1] || null;
    renderTabs();
    renderEditor();
    markSelected();
  }
  // 把高亮后的 HTML 按行切开，跨行的 span 在行尾闭合、下一行重新打开
  function splitHL(html) {
    const out = [];
    let cur = '', open = '', last = 0, m;
    const re = /<span class="[^"]*">|<\/span>|\n/g;
    while ((m = re.exec(html))) {
      cur += html.slice(last, m.index);
      last = re.lastIndex;
      if (m[0] === '\n') { out.push(cur + (open ? '</span>' : '')); cur = open; }
      else if (m[0] === '</span>') { cur += m[0]; open = ''; }
      else { cur += m[0]; open = m[0]; }
    }
    out.push(cur + html.slice(last));
    return out;
  }
  function hlLang(p) {
    const n = baseName(p).toLowerCase();
    if (n === 'dockerfile' || n === 'makefile') return n;
    if (n.startsWith('.env') || n === '.gitignore') return 'ini';
    const ext = n.includes('.') ? n.split('.').pop() : 'txt';
    return { vbs: 'txt', log: 'txt', mjs: 'js', cjs: 'js', jsx: 'js', tsx: 'ts', htm: 'html', svg: 'html', xml: 'html', vue: 'html' }[ext] || ext;
  }
  function renderCrumbs(t) {
    const crumbs = $('#crumbs');
    crumbs.classList.toggle('hidden', !t);
    if (!t) return;
    const rel = relPath(t.path);
    const segs = rel.split(/[\\/]/).filter(Boolean);
    $('#crumb-path').innerHTML = (rel === t.path ? '' : `<span class="seg">${esc(baseName(S.cwd))}</span>${ICON('chevR', 12)}`) +
      segs.map((s, i) => `<span class="seg">${esc(s)}</span>${i < segs.length - 1 ? ICON('chevR', 12) : ''}`).join('');
    const isMd = /\.(md|markdown)$/i.test(t.path) && t.content !== undefined;
    $('#ed-preview').classList.toggle('hidden', !isMd);
    $('#ed-preview').classList.toggle('active', !!t.preview);
    $('#ed-preview').title = t.preview ? '编辑源码' : '预览 Markdown';
    setIcon($('#ed-preview'), t.preview ? 'pencil' : 'eye', 15);
  }
  function renderEditor(opts = {}) {
    const body = $('#editor-body');
    $$('.code-view, .img-view, .info-view, .md-preview', body).forEach((e) => e.remove());
    const t = S.active;
    $('#welcome').classList.toggle('hidden', !!t);
    renderCrumbs(t);
    $('#st-cursor').textContent = '';
    $('#st-lang').textContent = t ? (t.image ? '图片' : t.pdf ? 'PDF' : LANG_OF(baseName(t.path))) : '';
    if (!t) return;
    if (t.image) {
      body.appendChild(h('div', { class: 'img-view' }, `<img src="/api/raw?path=${encodeURIComponent(t.path)}&t=${Date.now()}">`));
      return;
    }
    if (t.pdf) {
      body.appendChild(h('div', { class: 'img-view pdf-view' }, '<iframe src="/api/raw?path=' + encodeURIComponent(t.path) + '&t=' + Date.now() + '"></iframe>'));
      return;
    }
    if (t.binary || t.tooLarge) {
      const v = h('div', { class: 'info-view' }, `${ICON(t.binary ? 'cpu' : 'alert', 36)}<div>${t.binary ? '这是二进制文件，无法在编辑器中显示' : '文件过大（超过 5MB），无法在编辑器中打开'}</div>`);
      const b = h('button', { class: 'btn sm' }, ICON('external', 14) + '在资源管理器中显示');
      b.addEventListener('click', () => api('/api/open-external', { path: t.path }));
      v.appendChild(b);
      body.appendChild(v);
      return;
    }
    if (t.preview) {
      const pv = h('div', { class: 'md-preview md' });
      pv.innerHTML = MD.render(t.content);
      body.appendChild(pv);
      pv.scrollTop = t.pscroll || 0;
      pv.addEventListener('scroll', () => { t.pscroll = pv.scrollTop; });
      return;
    }
    const view = h('div', { class: 'code-view' });
    const gutter = h('div', { class: 'gutter' });
    const plain = t.content.length > HL_LIMIT;
    const area = h('div', { class: 'code-area' + (plain ? ' plain' : '') });
    const pre = h('pre', { class: 'hl' });
    const code = h('code');
    pre.appendChild(code);
    const ta = h('textarea', { spellcheck: 'false', wrap: 'off', autocapitalize: 'off', autocomplete: 'off' });
    ta.value = t.content;
    area.append(pre, ta);
    view.append(gutter, area);
    body.appendChild(view);
    const lang = hlLang(t.path);
    // 虚拟化高亮：只渲染可视区域附近的行；全文高亮在停止输入后后台完成
    const LH = 20, PAD_T = 10;
    let lineHtml = [], fullDirty = true, fullTimer = 0, raf = 0;
    const highlightAll = () => { fullTimer = 0; lineHtml = splitHL(MD.highlight(ta.value, lang)); fullDirty = false; paint(); };
    const highlightWindow = (a, b) => {
      const lines = ta.value.split('\n');
      const start = Math.max(0, a - 150);
      const hl = splitHL(MD.highlight(lines.slice(start, b).join('\n'), lang));
      lineHtml.length = lines.length;
      for (let i = a; i < b && i < lines.length; i++) lineHtml[i] = hl[i - start];
    };
    const paint = () => {
      raf = 0;
      if (plain) return;
      const top = ta.scrollTop, left = ta.scrollLeft;
      const first = Math.max(0, Math.floor((top - PAD_T) / LH) - 10);
      const count = Math.ceil(ta.clientHeight / LH) + 22;
      if (fullDirty) highlightWindow(first, first + count);
      code.innerHTML = lineHtml.slice(first, first + count).join('\n');
      code.style.transform = `translate(${-left}px, ${first * LH - top}px)`;
    };
    const schedulePaint = () => { if (!raf) raf = requestAnimationFrame(paint); };
    const syncScroll = () => { gutter.scrollTop = ta.scrollTop; paint(); };
    const doHL = () => { if (!plain) highlightAll(); };
    const updGutter = () => {
      const n = ta.value.split('\n').length;
      if (gutter._n !== n) { gutter._n = n; let s = ''; for (let i = 1; i <= n; i++) s += i + '\n'; gutter.textContent = s + '\n\n'; }
    };
    new ResizeObserver(schedulePaint).observe(area);
    const updCursor = () => {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
      $('#st-cursor').textContent = `行 ${line}，列 ${col}` + (sel ? `（已选 ${sel}）` : '');
    };
    doHL(); updGutter();
    ta.addEventListener('scroll', () => { syncScroll(); t.scroll = ta.scrollTop; t.scrollX = ta.scrollLeft; });
    ta.addEventListener('input', () => {
      t.content = ta.value;
      if (!t.dirty) { t.dirty = true; renderTabs(); }
      updGutter();
      if (plain) return;
      fullDirty = true;
      paint();
      clearTimeout(fullTimer);
      fullTimer = setTimeout(highlightAll, ta.value.length > 60000 ? 350 : 60);
    });
    for (const ev of ['keyup', 'click', 'select', 'focus']) ta.addEventListener(ev, updCursor);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd;
        if (s !== en && ta.value.slice(s, en).includes('\n')) {
          // 多行缩进/反缩进
          const ls = ta.value.lastIndexOf('\n', s - 1) + 1;
          const trail = ta.value[en - 1] === '\n' ? 1 : 0;
          const block = ta.value.slice(ls, en - trail);
          const out = (e.shiftKey ? block.replace(/^( {1,4}|\t)/gm, '') : block.replace(/^/gm, '    ')) + (trail ? '\n' : '');
          ta.setRangeText(out, ls, en, 'select');
        } else if (e.shiftKey) {
          const ls = ta.value.lastIndexOf('\n', s - 1) + 1;
          const m = ta.value.slice(ls).match(/^( {1,4}|\t)/);
          if (m) ta.setRangeText('', ls, ls + m[0].length, 'end');
        } else ta.setRangeText('    ', s, en, 'end');
        ta.dispatchEvent(new Event('input'));
      } else if (e.key === 'Enter' && !e.isComposing) {
        const s = ta.selectionStart;
        const ls = ta.value.lastIndexOf('\n', s - 1) + 1;
        const indent = ta.value.slice(ls, s).match(/^[ \t]*/)[0];
        const prev = ta.value.slice(ls, s).trimEnd();
        const extra = /[{[(:]$/.test(prev) ? '    ' : '';
        if (indent || extra) {
          e.preventDefault();
          ta.setRangeText('\n' + indent + extra, s, ta.selectionEnd, 'end');
          ta.dispatchEvent(new Event('input'));
        }
      }
    });
    if (opts.line) {
      const lines = ta.value.split('\n');
      let off = 0;
      for (let i = 0; i < opts.line - 1 && i < lines.length; i++) off += lines[i].length + 1;
      const start = off + Math.max(0, (opts.col || 1) - 1);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start, start + (opts.len || 0));
        ta.scrollTop = Math.max(0, (opts.line - 1) * 20 - ta.clientHeight / 3);
        syncScroll(); updCursor();
      });
    } else {
      if (t.scroll || t.scrollX) { ta.scrollTop = t.scroll || 0; ta.scrollLeft = t.scrollX || 0; requestAnimationFrame(syncScroll); }
    }
  }
  async function saveActive() {
    const t = S.active;
    if (!t || t.content === undefined) return;
    const snapshot = t.content;
    const doSave = (force) => api('/api/file', { path: t.path, content: snapshot, eol: t.eol, expectMtime: t.mtime, force });
    try {
      let r;
      try { r = await doSave(false); }
      catch (e) {
        if (!/外部被修改/.test(e.message)) throw e;
        if (!(await dialogConfirm('文件已被修改', `${baseName(t.path)} 在你打开之后被修改过（可能是 AI 改的）。用你的版本覆盖吗？`, { danger: true, okLabel: '覆盖' }))) return;
        r = await doSave(true);
      }
      t.mtime = r.mtime;
      if (t.content === snapshot) t.dirty = false;
      renderTabs(); toast('已保存 ' + baseName(t.path), 'ok', 1400); loadGit();
    } catch (e) { toast('保存失败：' + e.message, 'err'); }
  }
  function refreshOpenFile(p) {
    if (!p) return;
    const abs = absPath(p).toLowerCase();
    const t = S.tabs.find((x) => x.path.toLowerCase() === abs);
    if (t && t.dirty) { toast(`AI 修改了 ${baseName(t.path)}，而你在编辑器里有未保存的改动`, 'err', 5000); return; }
    if (t) {
      api('/api/file?path=' + encodeURIComponent(t.path)).then((r) => {
        Object.assign(t, r);
        if (t === S.active) renderEditor();
      }).catch(() => {});
    }
  }
  function toggleEditor(force) {
    const hide = force === true ? false : force === false ? true : !document.body.classList.contains('no-editor');
    document.body.classList.toggle('no-editor', hide);
    localStorage.setItem('noEditor', hide ? '1' : '0');
    syncLayoutButtons();
  }
  function toggleSidebar(force) {
    const hide = force === true ? false : force === false ? true : !document.body.classList.contains('no-sidebar');
    document.body.classList.toggle('no-sidebar', hide);
    localStorage.setItem('noSidebar', hide ? '1' : '0');
    syncLayoutButtons();
  }
  function syncLayoutButtons() {
    $('#toggle-editor').classList.toggle('active', !document.body.classList.contains('no-editor'));
    $('#toggle-sidebar').classList.toggle('active', !document.body.classList.contains('no-sidebar'));
  }
  function showPanel(name) {
    toggleSidebar(true);
    $$('.act[data-panel]').forEach((x) => x.classList.toggle('active', x.dataset.panel === name));
    $$('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'panel-' + name));
    if (name === 'sessions') loadSessions();
    if (name === 'search') setTimeout(() => { $('#grep-input').focus(); $('#grep-input').select(); }, 0);
  }
  $('#ed-preview').addEventListener('click', () => { const t = S.active; if (!t) return; t.preview = !t.preview; renderEditor(); });
  $('#ed-mention').addEventListener('click', () => S.active && insertMention(S.active.path));
  $('#ed-reveal').addEventListener('click', () => S.active && api('/api/open-external', { path: S.active.path }));

  // ================= 历史会话 =================
  async function loadSessions() {
    if (S.sessScope === 'all') { if (S.cwd) api('/api/sessions?cwd=' + encodeURIComponent(S.cwd)).then((r) => { S.sessions = r.items; }).catch(() => {}); return loadAllSessions(); }
    if (!S.cwd) { S.sessions = []; renderSessions(); return; }
    const r = await api('/api/sessions?cwd=' + encodeURIComponent(S.cwd)).catch(() => ({ items: [] }));
    S.sessions = r.items;
    renderSessions();
  }
  function sessRow(s) {
    const item = h('div', { class: 'sess' + (s.id === S.sessionId ? ' active' : ''), title: s.title + (s.cwd ? '\n' + s.cwd : ''), 'data-id': s.id },
      `<span class="s-ico">${ICON(s.pinned ? 'pin' : 'message', 15)}</span><div class="s-main"><div class="t">${esc(s.title)}</div><div class="d"><span class="sbadge-slot"></span><span class="rt">${relTime(s.mtime)}</span></div></div><button class="del" title="更多操作">${ICON('dots', 15)}</button>`);
    item.addEventListener('click', () => openSession(s));
    $('.t', item).addEventListener('dblclick', (e) => { e.stopPropagation(); renameSession(s); });
    $('.del', item).addEventListener('click', (e) => { e.stopPropagation(); sessionMenu(s, e.currentTarget); });
    item.addEventListener('contextmenu', (e) => { e.preventDefault(); sessionMenu(s, { x: e.clientX, y: e.clientY }); });
    const b = badgeHtml(s.id);
    if (b) { $('.sbadge-slot', item).innerHTML = b; item.classList.add('has-badge'); }
    return item;
  }
  S.sessScope = localStorage.getItem('sessScope') || 'cur';
  $$('#sess-scope button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === S.sessScope);
    b.addEventListener('click', () => {
      S.sessScope = b.dataset.v; localStorage.setItem('sessScope', S.sessScope);
      $$('#sess-scope button').forEach((x) => x.classList.toggle('on', x === b));
      loadSessions();
    });
  });
  const wsCollapsed = new Set(JSON.parse(localStorage.getItem('wsCollapsed') || '[]'));
  async function loadAllSessions() {
    const r = await api('/api/sessions/all?per=8').catch(() => ({ workspaces: [] }));
    S.allWs = r.workspaces.filter((w) => w.exists);
    renderAllSessions();
  }
  function renderAllSessions() {
    const el = $('#session-list');
    const q = $('#session-search').value.trim().toLowerCase();
    el.innerHTML = '';
    const list = (S.allWs || []).slice().sort((a, b) => (S.cwd && b.cwd.toLowerCase() === S.cwd.toLowerCase()) - (S.cwd && a.cwd.toLowerCase() === S.cwd.toLowerCase()) || b.latest - a.latest);
    let shown = 0;
    for (const w of list) {
      const items = (w.items || []).filter((x) => !q || x.title.toLowerCase().includes(q) || w.cwd.toLowerCase().includes(q));
      if (q && !items.length) continue;
      shown++;
      const isCur = S.cwd && w.cwd.toLowerCase() === S.cwd.toLowerCase();
      const key = w.cwd.toLowerCase();
      const collapsed = !q && wsCollapsed.has(key);
      const running = AGENTS.filter((a) => a.cwd && a.cwd.toLowerCase() === key && (a.busy || a.perms)).length;
      const head = h('div', { class: 'ws-head' + (collapsed ? ' collapsed' : ''), title: w.cwd },
        `<span class="wh-ico">${ICON('folder', 15)}</span><span class="wh-chev">${ICON('chevD', 13)}</span><span class="wh-name">${esc(baseName(w.cwd))}</span>${isCur ? '<span class="wh-tag">当前</span>' : ''}${running ? `<span class="sbadge s-run"><i></i>${running}</span>` : ''}<span class="wh-count">${w.total}</span><button class="wh-open" title="切换到这个工作区">${ICON('external', 13)}</button>`);
      head.addEventListener('click', (e) => {
        if (e.target.closest('.wh-open')) { openWorkspace(w.cwd); return; }
        if (wsCollapsed.has(key)) wsCollapsed.delete(key); else wsCollapsed.add(key);
        localStorage.setItem('wsCollapsed', JSON.stringify([...wsCollapsed]));
        renderAllSessions();
      });
      el.appendChild(head);
      if (collapsed) continue;
      const box = h('div', { class: 'ws-items' });
      for (const it of items) box.appendChild(sessRow(Object.assign(it, { cwd: w.cwd })));
      if (!q && w.total > w.items.length) {
        const more = h('button', { class: 'ws-more' }, `显示全部 ${w.total} 个会话`);
        more.addEventListener('click', async () => {
          more.textContent = '加载中…';
          const r = await api('/api/sessions?cwd=' + encodeURIComponent(w.cwd)).catch(() => ({ items: [] }));
          w.items = r.items; renderAllSessions();
        });
        box.appendChild(more);
      }
      el.appendChild(box);
    }
    if (!shown) el.innerHTML = `<div class="empty-note">${q ? '没有匹配的会话' : '还没有任何会话记录'}</div>`;
  }
  function renderSessions() {
    if (S.sessScope === 'all') return renderAllSessions();
    const el = $('#session-list');
    if (!S.cwd) { el.innerHTML = '<div class="empty-note">尚未打开文件夹</div>'; return; }
    const q = $('#session-search').value.trim().toLowerCase();
    const list0 = q ? S.sessions.filter((s) => s.title.toLowerCase().includes(q)) : S.sessions;
    const list = [...list0.filter((s) => s.pinned), ...list0.filter((s) => !s.pinned)];
    el.innerHTML = list.length ? '' : `<div class="empty-note">${q ? '没有匹配的会话' : '这个文件夹还没有会话记录<br>发送第一条消息开始吧'}</div>`;
    const now = new Date(); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const groupOf0 = (t) => (t >= today ? '今天' : t >= today - 864e5 ? '昨天' : t >= today - 7 * 864e5 ? '最近 7 天' : t >= today - 30 * 864e5 ? '最近 30 天' : '更早');
    const groupOf = (s) => (s.pinned ? '已置顶' : groupOf0(s.mtime));
    let last = '';
    for (const s of list) {
      const g = groupOf(s);
      if (g !== last) { el.appendChild(h('div', { class: 'sess-group' }, g)); last = g; }
      el.appendChild(sessRow(s));
    }
  }
  $('#session-search').addEventListener('input', renderSessions);
  function sessionMenu(s, anchor) {
    openMenu([
      { icon: 'edit', label: '重命名', kbd: '双击', onClick: () => renameSession(s) },
      { icon: 'pin', label: s.pinned ? '取消置顶' : '置顶', onClick: () => pinSession(s, !s.pinned) },
      { icon: 'branch', label: '分叉会话', title: '复制一份接着聊，原会话保持不变', onClick: () => forkSession(s) },
      'sep',
      { icon: 'copy', label: '复制会话 ID', onClick: () => copyText(s.id) },
      { icon: 'terminal', label: '复制命令行恢复命令', onClick: () => copyText(`cd /d "${s.cwd || S.cwd}" && "${S.cfg.exe || 'claude'}" --resume ${s.id}`) },
      'sep',
      { icon: 'trash', label: '删除', danger: true, onClick: () => deleteSession(s) },
    ], anchor, { width: 220 });
  }
  async function renameSession(s) {
    s = s || S.sessions.find((x) => x.id === S.sessionId);
    if (!s) { toast('当前对话还没有保存，发送一条消息后再重命名', 'err'); return; }
    const t = await dialogPrompt('重命名会话', { value: s.title, placeholder: '会话标题', okLabel: '保存' });
    if (!t || t === s.title) return;
    try {
      await api('/api/session/rename', { cwd: s.cwd || S.cwd, id: s.id, title: t });
      s.title = t;
      if (s.id === S.sessionId) setTitle(t);
      renderSessions();
      toast('已重命名', 'ok', 1200);
    } catch (e) { toast('重命名失败：' + e.message, 'err'); }
  }
  async function pinSession(s, pin) {
    await api('/api/session/pin', { cwd: s.cwd || S.cwd, id: s.id, pin }).catch((e) => toast(e.message, 'err'));
    s.pinned = pin;
    renderSessions();
  }
  async function deleteSession(s) {
    if (!(await dialogConfirm('删除会话', `删除「${s.title.slice(0, 40)}」的会话记录？`, { danger: true, okLabel: '删除' }))) return;
    await api('/api/session/delete', { cwd: s.cwd || S.cwd, id: s.id });
    if (s.id === S.sessionId) { await stopAgent(); newChat(); }
    const live = agentOf(s.id);
    if (live) await api('/api/agent/stop', { id: live.id }).catch(() => {});
    loadSessions();
  }
  // 分叉：用 --resume <id> --fork-session 打开一个新会话，历史相同，之后各走各的
  async function forkSession(s) {
    await openSession(s);
    if (S.sessionId !== s.id) return;
    if (S.agent) {
      if (S.busy) { toast('这个会话还在运行，等它完成后再分叉', 'err'); return; }
      // 断开与原会话进程的连接（它闲置一会儿后会自动关闭），分叉用一个新进程
      if (S.es) { S.es.close(); S.es = null; }
      S.agent = null; updateStatus();
    }
    S.resumeId = s.id;
    S.forkNext = true;
    S.sessionId = null;
    setTitle(s.title + '（分叉）');
    addNotice('已分叉：接下来的消息会保存为一个新会话，原会话不受影响');
    $$('.sess').forEach((e) => e.classList.remove('active'));
    ta.focus();
  }
  let sessSeq = 0;
  async function openSession(s) {
    // 其他工作区的会话：先切换工作区
    if (s.cwd && S.cwd && s.cwd.toLowerCase() !== S.cwd.toLowerCase()) { await openWorkspace(s.cwd); if (!S.cwd || S.cwd.toLowerCase() !== s.cwd.toLowerCase()) return; }
    if (s.id === S.sessionId && S.agent) return;
    const seq = ++sessSeq;
    await leaveChat();
    if (seq !== sessSeq) return;
    newChat();
    S.resumeId = s.id;
    S.sessionId = s.id;
    setTitle(s.title);
    // 这个会话的 Claude 还在后台运行：先记下事件序号，加载完历史再从这里接上
    await refreshAgents();
    const live = agentOf(s.id);
    let state = null;
    if (live) state = await api('/api/agent/state?id=' + live.id).catch(() => null);
    const r = await api(`/api/history?cwd=${encodeURIComponent(S.cwd)}&id=${s.id}`);
    if (seq !== sessSeq) return;
    S.loadingHistory = true;
    for (const m of r.items) handleMessage(m, true);
    S.loadingHistory = false;
    $$('.pgroup', msgs()).forEach((g) => { updateGroup(g); if (!g.classList.contains('single')) g.classList.remove('open'); });
    S.turnGroups = [];
    unseen.delete(s.id);
    if (state) {
      BG.delete(state.id);
      S.agent = state.id;
      S.resumeId = null;
      connect(state.id, state.seq);
      if (state.busy) {
        setBusy(true);
        S.busySince = state.busySince || Date.now();
        S.needAiHead = true;
        for (const m of state.permRequests || []) onControl(m);
      } else {
        $$('.tool-st.run').forEach((e) => { e.className = 'tool-st ok'; e.innerHTML = ICON('check', 14); });
        addNotice('以上为历史记录 · 继续输入即可接着聊');
      }
    } else {
      $$('.tool-st.run').forEach((e) => { e.className = 'tool-st ok'; e.innerHTML = ICON('check', 14); });
      addNotice('以上为历史记录 · 继续输入即可接着聊');
    }
    S.needAiHead = true;
    scrollBottom(true);
    $$('.sess').forEach((e) => e.classList.toggle('active', e.dataset.id === s.id));
    renderBgPill();
  }

  // ================= 后台会话 =================
  // 切到别的会话时，正在工作的 Claude 不会被中止，而是在后台继续；会话列表里显示状态，完成或需要确认时提醒
  const BG = new Map();        // agentId -> { title, cwd, sessionId }
  const unseen = new Set();    // 在后台完成、还没看过的会话 ID
  let AGENTS = [];             // 服务器上所有活着的 Claude 进程
  const agentOf = (sid) => sid && AGENTS.find((a) => a.sessionId === sid);
  async function leaveChat() {
    if (S.agent && (S.busy || S.pendingPerms.size)) {
      const id = S.agent;
      BG.set(id, { title: S.title, cwd: S.cwd, sessionId: S.sessionId });
      if (S.es) { S.es.close(); S.es = null; }
      S.agent = null;
      if (S.queue.length) toast('排队中的 ' + S.queue.length + ' 条消息已取消', 'info');
      setBusy(false);
      toast('「' + S.title.slice(0, 24) + '」转到后台继续运行', 'info', 2400);
      refreshAgents();
    } else await stopAgent();
  }
  function agentStatus(a) {
    if (!a) return null;
    if (a.perms) return 'perm';
    if (a.busy) return 'run';
    return null;
  }
  async function refreshAgents() {
    const r = await api('/api/agents').catch(() => null);
    if (!r) return;
    const prev = new Map(AGENTS.map((a) => [a.id, a]));
    AGENTS = r.items;
    for (const a of AGENTS) {
      if (a.id === S.agent) continue;
      const p = prev.get(a.id);
      const info = BG.get(a.id) || { title: a.title || '后台会话', cwd: a.cwd, sessionId: a.sessionId };
      if (BG.has(a.id) && a.sessionId) info.sessionId = a.sessionId;
      const title = '「' + (info.title || '后台会话').slice(0, 24) + '」';
      const open = () => openSession({ id: a.sessionId, title: info.title, cwd: a.cwd });
      if (p && p.busy && !a.busy && a.sessionId) {
        unseen.add(a.sessionId);
        toast(title + ' 已完成，点击查看', 'ok', 6000, open);
        notifyBg(title + ' 已完成', open);
      }
      if (p && !p.perms && a.perms) {
        toast(title + ' 需要你的确认，点击处理', 'warn', 8000, open);
        notifyBg(title + ' 需要你的确认', open);
      }
    }
    for (const id of [...BG.keys()]) if (!AGENTS.some((a) => a.id === id)) BG.delete(id);
    renderBgPill();
    updateSessionBadges();
  }
  function notifyBg(text, open) {
    if (!document.hidden || !window.Notification || Notification.permission !== 'granted') return;
    try { const n = new Notification('Claude Studio', { body: text, tag: 'claude-studio-bg' }); n.onclick = () => { window.focus(); open(); }; } catch {}
  }
  setInterval(() => { if (!document.hidden || BG.size) refreshAgents(); }, 2500);
  function bgList() {
    return AGENTS.filter((a) => a.id !== S.agent && a.sessionId !== S.sessionId && (a.busy || a.perms || unseen.has(a.sessionId)))
      .map((a) => ({ a, info: BG.get(a.id) || { title: a.title || (S.sessions.find((x) => x.id === a.sessionId) || {}).title || '后台会话' } }));
  }
  function renderBgPill() {
    const pill = $('#bg-pill');
    const doneOnly = [...unseen].filter((sid) => sid !== S.sessionId && !AGENTS.some((a) => a.sessionId === sid && (a.busy || a.perms)));
    const list = bgList();
    const n = list.length + doneOnly.filter((sid) => !list.some((x) => x.a.sessionId === sid)).length;
    pill.classList.toggle('hidden', !n);
    const perm = list.some((x) => x.a.perms);
    const run = list.some((x) => x.a.busy);
    pill.className = 'bg-pill' + (n ? '' : ' hidden') + (perm ? ' bp-perm' : run ? ' bp-run' : ' bp-done');
    pill.innerHTML = `<span class="bdot"></span>后台 ${n}`;
    pill.title = perm ? '有后台会话在等你确认' : run ? '有会话在后台运行' : '有后台会话已完成';
  }
  $('#bg-pill').addEventListener('click', (e) => {
    const items = [{ header: '后台会话' }];
    for (const { a, info } of bgList()) {
      const st = a.perms ? '等待确认' : a.busy ? '运行中 · ' + fmtDur(Date.now() - (a.busySince || Date.now())) : '已完成';
      items.push({ icon: a.perms ? 'shield' : a.busy ? 'zap' : 'check', label: info.title || '后台会话', sub: st + ' · ' + baseName(a.cwd), onClick: () => openSession({ id: a.sessionId, title: info.title, cwd: a.cwd }) });
    }
    for (const sid of unseen) {
      if (sid === S.sessionId || AGENTS.some((a) => a.sessionId === sid && (a.busy || a.perms))) continue;
      const a = AGENTS.find((x) => x.sessionId === sid);
      if (a && bgList().some((x) => x.a === a)) continue;
      const ss = S.sessions.find((x) => x.id === sid);
      items.push({ icon: 'check', label: (ss && ss.title) || '后台会话', sub: '已完成', onClick: () => openSession({ id: sid, title: (ss && ss.title) || '', cwd: a ? a.cwd : S.cwd }) });
    }
    openMenu(items, e.currentTarget, { alignRight: true, width: 300 });
  });
  function badgeHtml(sid) {
    const st = agentStatus(agentOf(sid));
    if (st === 'perm') return '<span class="sbadge s-perm"><i></i>等待确认</span>';
    if (st === 'run') return '<span class="sbadge s-run"><i></i>运行中</span>';
    if (unseen.has(sid) && sid !== S.sessionId) return '<span class="sbadge s-done"><i></i>已完成</span>';
    return '';
  }
  function updateSessionBadges() {
    $$('.sess[data-id]').forEach((row) => {
      const b = $('.sbadge-slot', row);
      if (!b) return;
      const html = badgeHtml(row.dataset.id);
      if (b.innerHTML !== html) b.innerHTML = html;
      row.classList.toggle('has-badge', !!html);
    });
  }

  // ================= Agent =================
  async function ensureAgent() {
    if (S.agent) return S.agent;
    if (!S.cwd) throw new Error('请先打开一个文件夹作为工作区');
    const r = await api('/api/agent/start', {
      cwd: S.cwd, model: S.model, permissionMode: S.mode,
      resume: S.resumeId || undefined, effort: S.cfg.effort || undefined, fork: !!(S.forkNext && S.resumeId),
    });
    if (S.forkNext) { S.forkNext = false; S.forkTitle = S.title; }
    S.agent = r.id;
    connect(r.id);
    return r.id;
  }
  function connect(id, since = 0) {
    if (S.es) S.es.close();
    const es = new EventSource('/api/agent/events?id=' + id + (since ? '&since=' + since : ''));
    S.es = es;
    es.onmessage = (e) => {
      if (S.agent !== id) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      handleMessage(m, false);
    };
    es.onerror = () => {
      if (S.agent !== id) { es.close(); return; }
      if (es.readyState === 2) { // 浏览器已放弃重连（例如服务重启后 404）
        S.agent = null; S.es = null; S.resumeId = S.sessionId || S.resumeId;
        if (S.busy) { setBusy(false); addError('与 Claude 的连接已断开，再发一条消息会自动恢复这个会话'); }
        updateStatus();
      }
    };
    updateStatus();
  }
  async function stopAgent() {
    const id = S.agent;
    S.agent = null;
    if (S.es) { S.es.close(); S.es = null; }
    setBusy(false);
    if (id) await api('/api/agent/stop', { id }).catch(() => {});
    updateStatus();
  }
  function newChat() {
    S.seenUuids = new Set();
    S.forkNext = false; S.forkTitle = null; S.turnGroups = []; S.turnEdits = new Map(); S.lastTurn = null;
    S.cards.clear(); S.live = []; S.cost = 0; S.sessionId = null; S.resumeId = null; S.pendingPerms.clear();
    S.usage = null; S.contextWindow = 0; S.queue = []; S.log = []; S.turnTexts = []; S.needAiHead = true; S.lastTotalCost = 0;
    renderQueue();
    const m = $('#messages');
    m.innerHTML = '';
    m.appendChild(emptyChat);
    m.appendChild(working);
    emptyChat.classList.remove('hidden');
    setTitle('新对话');
    setBusy(false);
    updateStatus();
    $$('.sess').forEach((e) => e.classList.remove('active'));
    $('#scroll-down').classList.add('hidden');
  }
  const emptyChat = $('#empty-chat');
  const working = h('div', { class: 'working hidden' }, '<span class="orb"></span><span class="w-text">Claude 正在工作…</span><span class="w-time"></span>');
  function setTitle(t) { S.title = t; $('#chat-title').textContent = t; $('#chat-title').title = t; }
  function setWork(label) { S.workLabel = label; $('.w-text', working).textContent = label; }

  async function sendMessage() {
    const ta = $('#input');
    const text = ta.value.trim();
    if (!text && !S.images.length && !S.files.length) return;
    if (attPending()) { toast('附件还在添加中，请稍等…'); return; }
    hidePopup();
    if (text === '/clear' || text === '/new') { ta.value = ''; autoGrow(); await leaveChat(); newChat(); return; }
    const images = S.images.slice(), files = S.files.slice();
    ta.value = ''; autoGrow();
    S.images = []; S.files = []; renderAttachments();
    if (S.busy || S.queue.length) {
      S.queue.push({ text, images, files });
      if (!S.busy) setTimeout(flushQueue, 0);
      renderQueue();
      updateSendBtn();
      return;
    }
    await doSend(text, images, files);
  }
  async function doSend(text, images, files = []) {
    let id;
    try { id = await ensureAgent(); } catch (e) { toast(e.message, 'err'); $('#input').value = text; S.images = images; S.files = files; renderAttachments(); autoGrow(); return false; }
    addUserBubble(text, images, files);
    S.lastTurn = { text, images, files };
    S.turnEdits = new Map(); S.turnGroups = [];
    if (S.title === '新对话') setTitle(text.slice(0, 50) || (files[0] && files[0].name) || '图片');
    const extra = [];
    try { const blk = await buildAttachmentBlock(files); if (blk) extra.push(blk); } catch {}
    const body = text || (files.length ? '请查看附件' : '请看图片');
    S.turnTexts = []; S.touched = false; S.interrupted = false;
    setBusy(true);
    try {
      try {
        await api('/api/agent/send', { id, text: body, extra, title: S.title, images: images.map((i) => ({ mime: i.mime, data: i.data })) });
      } catch (e) {
        if (!/agent not found|409|Conflict/i.test(e.message)) throw e;
        // 进程已不存在：恢复会话后重发一次
        S.agent = null; S.resumeId = S.sessionId || S.resumeId;
        id = await ensureAgent();
        await api('/api/agent/send', { id, text: body, extra, images: images.map((i) => ({ mime: i.mime, data: i.data })) });
      }
    } catch (e) {
      setBusy(false);
      addError('发送失败：' + e.message);
    }
    return true;
  }
  function renderQueue() {
    const el = $('#queue');
    el.innerHTML = '';
    el.classList.toggle('hidden', !S.queue.length);
    S.queue.forEach((q, i) => {
      const it = h('div', { class: 'q-item' }, `${ICON('queue', 14)}<span class="qt">${esc(q.text || (q.files || []).map((f) => f.name).join('、') || '[图片]')}</span>${(q.files || []).length + q.images.length ? `<span class="tag">${ICON('clip', 11)}${(q.files || []).length + q.images.length}</span>` : ''}<span class="tag">排队中</span><button class="icon-btn sm" title="取消">${ICON('x', 13)}</button>`);
      $('button', it).addEventListener('click', () => { S.queue.splice(i, 1); renderQueue(); });
      el.appendChild(it);
    });
  }
  function flushQueue() {
    if (S.busy || !S.queue.length) return;
    const q = S.queue.shift();
    renderQueue();
    doSend(q.text, q.images, q.files || []);
  }
  async function interrupt() {
    if (!S.agent) return;
    for (const [rid, el] of S.pendingPerms) { answerPerm(rid, el, false, { interrupt: true, message: '用户中断' }); }
    if (S.queue.length) {
      // 中断时把排队的消息放回输入框，避免自动继续执行
      const ta = $('#input');
      ta.value = [ta.value, ...S.queue.map((q) => q.text)].filter(Boolean).join('\n');
      for (const q of S.queue) { S.images.push(...q.images); S.files.push(...(q.files || [])); }
      renderAttachments();
      S.queue = []; renderQueue(); autoGrow();
    }
    S.interrupted = true;
    await api('/api/agent/interrupt', { id: S.agent }).catch(() => {});
    addNotice('已中断');
  }
  let busyTimer = 0;
  function setBusy(b) {
    const was = S.busy;
    S.busy = b;
    if (b && !was) { S.busySince = Date.now(); setWork('Claude 正在工作…'); }
    working.classList.toggle('hidden', !b);
    if (b) { msgs().appendChild(working); }
    clearInterval(busyTimer);
    if (b) busyTimer = setInterval(tickBusy, 1000);
    tickBusy();
    $('#input').placeholder = b ? 'Claude 工作中… 可以继续输入，消息会排队发送' : '描述你的需求…  @ 引用文件  / 使用命令';
    updateSendBtn();
    updateStatus();
    updateDocTitle();
  }
  function tickBusy() {
    const t = S.busy ? fmtDur(Date.now() - S.busySince) : '';
    $('.w-time', working).textContent = t;
    if (S.busy) $('#st-conn-text').textContent = '工作中 · ' + t;
  }
  function updateSendBtn() {
    const btn = $('#send-btn');
    const hasText = !!($('#input').value.trim() || S.images.length || S.files.length);
    btn.classList.toggle('stop', S.busy);
    btn.classList.toggle('pending', !S.busy && hasText && attPending());
    btn.classList.toggle('has-text', S.busy && hasText);
    btn.disabled = !S.busy && !hasText;
    btn.title = S.busy ? (hasText ? '加入队列 (Enter)' : '中断 (Esc)') : '发送 (Enter)';
  }
  function updateStatus() {
    const led = $('#st-conn .led');
    led.className = 'led' + (S.agent ? (S.busy ? ' busy' : ' on') : '');
    if (!S.busy) $('#st-conn-text').textContent = S.agent ? '已连接' : (S.cwd ? '就绪' : '未打开工作区');
    $('#st-conn').title = S.agent ? 'Claude 进程运行中' : '发送消息后自动启动 Claude';
    const mOpt = MODELS.find((m) => m[0] === S.model);
    const modeOpt = MODES.find((m) => m[0] === S.mode) || MODES[0];
    $('#st-model').innerHTML = `${ICON('cpu', 12)}${esc(S.modelName || (mOpt ? mOpt[1] : S.model))}`;
    $('#st-cost').textContent = S.cost ? `$${S.cost.toFixed(4)}` : '';
    $('#st-cost').title = '本会话花费';
    const ring = $('#ctx-ring');
    if (S.usage) {
      const u = S.usage;
      const ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      const win = S.contextWindow || 200000;
      const pct = Math.min(1, ctx / win);
      $('#st-tokens').textContent = `上下文 ${fmtTokens(ctx)} / ${fmtTokens(win)}`;
      const C = 2 * Math.PI * 8;
      ring.innerHTML = `<svg width="22" height="22" viewBox="0 0 22 22"><circle class="bg" cx="11" cy="11" r="8"/><circle class="fg" cx="11" cy="11" r="8" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" transform="rotate(-90 11 11)"/></svg>`;
      ring.className = 'ctx-ring' + (pct > 0.9 ? ' full' : pct > 0.7 ? ' warn' : '') + (pct < 0.5 ? ' hidden' : '');
      ring.title = `上下文已用 ${Math.round(pct * 100)}%（${fmtTokens(ctx)} / ${fmtTokens(win)} tokens）` + (pct > 0.7 ? '\n可以输入 /compact 压缩上下文' : '');
    } else { $('#st-tokens').textContent = ''; ring.classList.add('hidden'); }
    renderPills(modeOpt);
  }
  function renderPills(modeOpt) {
    modeOpt = modeOpt || MODES.find((m) => m[0] === S.mode) || MODES[0];
    const mp = $('#mode-pill');
    mp.className = 'pill m-' + modeOpt[0];
    mp.innerHTML = `${ICON(modeOpt[2], 13)}<span class="pl">${esc(modeOpt[1])}</span>${ICON('chevD', 12)}`;
    mp.title = '权限模式：' + modeOpt[3];
    const mOpt = MODELS.find((m) => m[0] === S.model);
    $('#model-pill').innerHTML = `${ICON('cpu', 13)}<span class="pl">${esc(mOpt ? mOpt[1] : S.model)}</span>${ICON('chevD', 12)}`;
  }

  // ================= 消息渲染 =================
  const msgs = () => $('#messages');
  function nearBottom(px = 140) { const m = msgs(); return m.scrollHeight - m.scrollTop - m.clientHeight < px; }
  function scrollBottom(force) { const m = msgs(); if (force || S._stick) m.scrollTop = m.scrollHeight; }
  // 只有用户自己滚动（滚轮 / 触摸 / 键盘 / 拖滚动条）才会解除跟随；回到底部附近自动恢复
  let userScrollAt = 0;
  const markUserScroll = () => { userScrollAt = Date.now(); };
  msgs().addEventListener('wheel', (e) => { markUserScroll(); if (e.deltaY < 0) { S._stick = false; $('#scroll-down').classList.remove('hidden'); } }, { passive: true });
  ['touchmove', 'mousedown', 'keydown'].forEach((t) => msgs().addEventListener(t, markUserScroll, { passive: true }));
  msgs().addEventListener('scroll', () => {
    if (nearBottom(12)) S._stick = true;
    else if (Date.now() - userScrollAt < 800) S._stick = false;
    $('#scroll-down').classList.toggle('hidden', S._stick || nearBottom(40));
  });
  // 内容在渲染后才变高（图片加载、代码高亮）时也跟到底部
  new ResizeObserver(() => { if (S._stick) msgs().scrollTop = msgs().scrollHeight; }).observe(msgs());
  msgs().addEventListener('load', () => { if (S._stick) scrollBottom(true); }, true);
  S._stick = true;
  $('#scroll-down').addEventListener('click', () => { S._stick = true; const m = msgs(); m.scrollTo({ top: m.scrollHeight, behavior: 'smooth' }); });
  function append(el) {
    emptyChat.classList.add('hidden');
    if (working.parentNode === msgs()) msgs().insertBefore(el, working); else msgs().appendChild(el);
    if (S._stick) msgs().scrollTop = msgs().scrollHeight;
    return el;
  }
  // 消息区里最后一个元素（忽略“正在工作”指示）
  function lastMsgEl() {
    let el = working.parentNode === msgs() ? working.previousElementSibling : msgs().lastElementChild;
    while (el && el === emptyChat) el = el.previousElementSibling;
    return el;
  }

  // ---- 过程分组：连续的思考 / 工具调用收进一个可折叠的组，标题是活动摘要；本轮完成后自动折叠 ----
  const CAT_OF_CLS = { 't-cmd': 'cmd', 't-read': 'read', 't-edit': 'edit', 't-search': 'search', 't-web': 'web', 't-agent': 'agent' };
  const CAT_TEXT = {
    think: () => '思考', read: (n) => `读取 ${n} 个文件`, edit: (n) => `编辑 ${n} 个文件`, cmd: (n) => `执行 ${n} 条命令`,
    search: (n) => `搜索 ${n} 次`, web: (n) => `访问网页 ${n} 次`, agent: (n) => `${n} 个子智能体`, other: (n) => `调用工具 ${n} 次`,
  };
  const CAT_ORDER = ['think', 'read', 'search', 'edit', 'cmd', 'web', 'agent', 'other'];
  function newGroup() {
    const g = h('div', { class: 'pgroup open single' }, `<button class="pg-head"><span class="pg-ico"></span><span class="pg-title"></span><span class="pg-stat"></span><span class="pg-chev">${ICON('chevD', 14)}</span></button><div class="pg-body"></div>`);
    $('.pg-head', g).addEventListener('click', () => { g.classList.toggle('open'); g.dataset.user = '1'; });
    append(g);
    (S.turnGroups || (S.turnGroups = [])).push(g);
    return g;
  }
  function updateGroup(g) {
    if (!g) return;
    const steps = [...$('.pg-body', g).children];
    g.classList.toggle('single', steps.length < 2);
    const cnt = {};
    let add = 0, del = 0, err = 0;
    const filesOf = { read: new Set(), edit: new Set() };
    for (const st of steps) {
      const c = st.dataset.cat || 'other';
      if ((c === 'read' || c === 'edit') && st.dataset.fp) filesOf[c].add(st.dataset.fp.toLowerCase());
      else cnt[c] = (cnt[c] || 0) + 1;
      add += +(st.dataset.add || 0); del += +(st.dataset.del || 0);
      if ($('.tool-st.err', st)) err++;
    }
    for (const c of ['read', 'edit']) if (filesOf[c].size) cnt[c] = (cnt[c] || 0) + filesOf[c].size;
    const parts = CAT_ORDER.filter((c) => cnt[c]).map((c) => CAT_TEXT[c](cnt[c]));
    const running = !!$('.tool-st.run, .thinking.live', g) && S.busy;
    $('.pg-title', g).textContent = parts.join(' · ') || '处理中';
    $('.pg-stat', g).innerHTML = (add || del ? `<span class="a">+${add}</span><span class="d">-${del}</span>` : '') + (err ? `<span class="e">${err} 个失败</span>` : '');
    $('.pg-ico', g).innerHTML = running ? '<span class="spin"></span>' : ICON(err ? 'alert' : 'checks', 14);
    g.classList.toggle('running', running);
    g.classList.toggle('has-err', !!err);
  }
  function addStep(el) {
    let g = lastMsgEl();
    if (!g || !g.classList.contains('pgroup')) g = newGroup();
    $('.pg-body', g).appendChild(el);
    updateGroup(g);
    if (S._stick) msgs().scrollTop = msgs().scrollHeight;
    return el;
  }
  // 本轮正常完成后折叠所有过程组（中断、出错或用户手动展开过的不折叠）
  function foldTurnGroups() {
    for (const g of S.turnGroups || []) { updateGroup(g); if (!g.dataset.user && !g.classList.contains('single') && !g.classList.contains('has-err')) g.classList.remove('open'); }
    S.turnGroups = [];
  }
  function appendAi(el, ts) {
    if (S.needAiHead) {
      S.needAiHead = false;
      const d = ts ? new Date(ts) : new Date();
      append(h('div', { class: 'ai-head' }, `<span class="avatar">${ICON('logo', 12)}</span><b>Claude</b><span class="time">${clock(d)}</span>`));
    }
    if (el.classList.contains('thinking') || (el.classList.contains('tool') && !el.classList.contains('todo-card'))) return addStep(el);
    return append(el);
  }
  function addNotice(t) { return append(h('div', { class: 'notice' }, esc(t))); }
  function addError(t, { retry = false } = {}) {
    const el = h('div', { class: 'err-card' }, ICON('alert', 16) + '<pre></pre>');
    $('pre', el).textContent = t;
    if (retry && S.lastTurn) {
      const b = h('button', { class: 'btn sm' }, ICON('retry', 13) + '重试');
      const lt = S.lastTurn;
      b.addEventListener('click', () => { if (S.busy) return toast('Claude 正在工作，稍后再试'); el.remove(); doSend(lt.text, lt.images, lt.files); });
      el.appendChild(b);
    }
    return append(el);
  }
  function maskSecrets(html) {
    return html.replace(/\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|xox[bp]-[A-Za-z0-9-]{20,})/g, (m) => m.slice(0, 8) + '•'.repeat(Math.min(16, m.length - 8)));
  }
  function addUserBubble(text, images = [], files = []) {
    const el = h('div', { class: 'msg-user' });
    if (files.length) {
      const box = h('div', { class: 'files' });
      for (const f of files) box.appendChild(fileChip(f));
      el.appendChild(box);
    }
    if (images.length) {
      const box = h('div', { class: 'imgs' });
      for (const i of images) {
        const img = h('img', { src: i.url || `data:${i.mime};base64,${i.data}` });
        img.addEventListener('click', () => lightbox(img.src));
        box.appendChild(img);
      }
      el.appendChild(box);
    }
    if (text) el.appendChild(h('div', { class: 'bubble' }, maskSecrets(esc(text))));
    const acts = h('div', { class: 'msg-actions' });
    const cp = h('button', { title: '复制' }, ICON('copy', 13) + '复制');
    cp.addEventListener('click', () => copyText(text));
    const ed = h('button', { title: '放回输入框编辑' }, ICON('edit', 13) + '编辑');
    ed.addEventListener('click', () => {
      const ta = $('#input'); ta.value = text;
      // 附件一起放回去（历史里还原出来的附件只有路径，同样可以再次发送）
      S.images = images.map((i) => ({ mime: i.mime, data: i.data, url: i.url || 'data:' + i.mime + ';base64,' + i.data }));
      S.files = files.filter((f) => f.path || f.paste).map((f) => Object.assign({}, f, { id: ++attSeq }));
      renderAttachments(); autoGrow(); ta.focus(); updateSendBtn();
    });
    if (text) acts.append(cp);
    if (text || files.length || images.length) acts.append(ed);
    el.appendChild(acts);
    append(el);
    S.log.push({ role: 'user', text: text + (images.length ? `\n[${images.length} 张图片]` : '') + files.map((f) => '\n[附件] ' + (f.path || f.name)).join('') });
    S.needAiHead = true;
    S._stick = true;
    scrollBottom(true);
  }
  function lightbox(src) {
    const lb = h('div', { class: 'lightbox' }, `<img src="${src}">`);
    lb.addEventListener('click', () => lb.remove());
    document.body.appendChild(lb);
  }
  function mdEl(text, cls = 'msg-ai md') {
    const el = h('div', { class: cls });
    el.innerHTML = MD.render(text);
    return el;
  }

  function handleMessage(m, fromHistory) {
    if (m.uuid && (m.type === 'assistant' || m.type === 'user')) {
      if (S.seenUuids.has(m.uuid)) return;
      S.seenUuids.add(m.uuid);
    }
    switch (m.type) {
      case 'system': return onSystem(m);
      case 'stream_event': return onStream(m);
      case 'assistant': return onAssistant(m, fromHistory);
      case 'user': return onUser(m, fromHistory);
      case 'result': return onResult(m);
      case 'control_request': return onControl(m);
      case 'studio': return onStudio(m);
      case 'rate_limit_event': {
        const r = m.rate_limit_info || {};
        if (r.status && r.status !== 'allowed' && r.status !== 'allowed_warning') addNotice('已达到用量上限' + (r.resetsAt ? `，将在 ${new Date(r.resetsAt * 1000).toLocaleString()} 重置` : ''));
      }
    }
  }
  function onSystem(m) {
    if (m.subtype === 'init') {
      S.sessionId = m.session_id;
      if (S.forkTitle) { const t = S.forkTitle; S.forkTitle = null; setTimeout(() => api('/api/session/rename', { cwd: S.cwd, id: m.session_id, title: t }).then(loadSessions).catch(() => {}), 1500); }
      S.modelName = m.model;
      if (m.slash_commands && !S.commands.length) S.commands = m.slash_commands.map((n) => ({ name: n, description: '' }));
      updateStatus();
    } else if (m.subtype === 'compact_boundary') {
      const md = m.compact_metadata || {};
      const pre = md.preTokens || md.pre_tokens;
      const el = h('details', { class: 'compact-row' }, `<summary>${ICON('collapse', 14)}<span>上下文已压缩${pre ? ' · 压缩前 ' + fmtTokens(pre) + ' tokens' : ''}${md.trigger === 'auto' ? ' · 自动' : ''}</span><span class="cr-prev"></span>${ICON('chevR', 12, 'chev')}</summary><div class="cr-body md">（摘要会在压缩完成后显示）</div>`);
      S.lastCompact = el;
      append(el);
    } else if (m.subtype === 'api_retry' || m.subtype === 'api_error') {
      setWork('API 重试中…');
    }
  }
  function onStudio(m) {
    if (m.subtype === 'init_info') {
      const d = m.data || {};
      if (Array.isArray(d.commands)) {
        S.commands = d.commands.map((c) => ({ name: c.name, description: c.description || '', argumentHint: c.argumentHint || '' }));
        try { localStorage.setItem('commands', JSON.stringify(S.commands)); } catch {}
      }
    } else if (m.subtype === 'stderr') {
      S.stderr = ((S.stderr || '') + m.text).slice(-4000);
      console.warn('[claude stderr]', m.text);
    } else if (m.subtype === 'error') {
      addError(m.text);
      setBusy(false);
    } else if (m.subtype === 'exit') {
      if (S.agent) {
        if (m.code !== 0 && m.code !== null) addError(`Claude 进程意外退出 (code ${m.code})\n${S.stderr || ''}`.trim());
        S.agent = null;
        S.resumeId = S.sessionId;
        if (S.es) { S.es.close(); S.es = null; }
        setBusy(false);
        setTimeout(flushQueue, 50);
      }
    } else if (m.subtype === 'compact_summary') {
      let el = S.lastCompact && S.lastCompact.isConnected && !S.lastCompact.dataset.filled ? S.lastCompact : null;
      if (!el) { onSystem({ subtype: 'compact_boundary' }); el = S.lastCompact; }
      el.dataset.filled = '1';
      const body = String(m.text || '')
        .replace(/^This session is being continued from a previous conversation[^\n]*\n+/, '')
        .replace(/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, '')
        .replace(/^Summary:\s*/, '');
      $('.cr-body', el).innerHTML = MD.render(body);
      $('.cr-prev', el).textContent = body.replace(/\s+/g, ' ').slice(0, 80);
    } else if (m.subtype === 'permission_answered') {
      const el = S.pendingPerms.get(m.request_id);
      if (el) finishPerm(m.request_id, el, m.allow);
    }
  }

  // ---- 流式输出 ----
  function onStream(m) {
    if (m.parent_tool_use_id) return;
    const ev = m.event || {};
    if (ev.type === 'content_block_start') {
      const b = ev.content_block || {};
      if (b.type === 'text') {
        const el = appendAi(h('div', { class: 'msg-ai md streaming' }));
        S.live.push({ kind: 'text', el, text: '' });
        setWork('正在回复…');
      } else if (b.type === 'thinking') {
        const el = appendAi(thinkingEl('', true));
        S.live.push({ kind: 'thinking', el, text: '', t0: Date.now() });
        setWork('思考中…');
      }
    } else if (ev.type === 'content_block_delta') {
      const d = ev.delta || {};
      const kind = d.type === 'text_delta' ? 'text' : d.type === 'thinking_delta' ? 'thinking' : null;
      if (!kind) return;
      const live = [...S.live].reverse().find((l) => l.kind === kind);
      if (!live) return;
      live.text += d.text || d.thinking || '';
      if (kind === 'text') scheduleRender(live);
      else { $('.body', live.el).textContent = live.text; setThinkPreview(live.el, live.text, true); }
      scrollBottom();
    }
  }
  function scheduleRender(live) {
    if (live.raf) return;
    live.raf = requestAnimationFrame(() => {
      live.raf = null;
      live.el.innerHTML = MD.render(live.text);
      scrollBottom();
    });
  }
  function setThinkPreview(el, text, live) {
    // 取最近一段“已写完”的段落（直播时最后一段可能还没写完）的第一行
    const paras = String(text || '').split(/\r?\n(?:[\t ]*\r?\n)+/).map((p) => p.trim()).filter(Boolean);
    const p = live && paras.length > 1 ? paras[paras.length - 2] : paras[paras.length - 1] || '';
    const line = p.split('\n')[0].replace(/\*\*|__|^#+\s*|`/g, '').trim();
    const pv = $('.th-prev', el);
    if (pv) pv.textContent = line;
  }
  function thinkingEl(text, live) {
    const el = h('details', { class: 'thinking' + (live ? ' live' : '') }, `<summary>${ICON('brain', 14)}<span class="th-label">${live ? '思考中…' : '思考过程'}</span><span class="th-prev"></span>${ICON('chevR', 12, 'chev')}</summary><div class="body"></div>`);
    $('.body', el).textContent = text;
    el.dataset.cat = 'think';
    if (text) setThinkPreview(el, text, false);
    if (P.expandThinking) el.open = true;
    return el;
  }
  function takeLive(kind) {
    const i = S.live.findIndex((l) => l.kind === kind);
    if (i < 0) return null;
    const [l] = S.live.splice(i, 1);
    if (l.raf) cancelAnimationFrame(l.raf);
    return l;
  }
  function finishThinking(el, text, t0) {
    el.classList.remove('live');
    const secs = t0 ? Math.max(1, Math.round((Date.now() - t0) / 1000)) : 0;
    $('.th-label', el).textContent = secs ? `已思考 ${secs} 秒` : '思考过程';
    if (text) { $('.body', el).textContent = text; setThinkPreview(el, text, false); }
    else { el.classList.add('empty'); $('.body', el).textContent = '（思考内容未公开）'; }
    updateGroup(el.closest('.pgroup'));
  }

  // ---- 完整消息 ----
  function onAssistant(m, fromHistory) {
    const content = (m.message && m.message.content) || [];
    const ts = fromHistory ? m.timestamp : null;
    if (m.parent_tool_use_id) {
      const parent = S.cards.get(m.parent_tool_use_id);
      if (parent) for (const b of content) if (b.type === 'tool_use') addSubAct(parent, b);
      return;
    }
    if (typeof content === 'string') { appendAi(mdEl(content), ts); S.log.push({ role: 'assistant', text: content }); return; }
    for (const b of content) {
      if (b.type === 'text') {
        if (!b.text || !b.text.trim()) { const l = takeLive('text'); if (l) l.el.remove(); continue; }
        const l = !fromHistory && takeLive('text');
        if (l) { l.el.classList.remove('streaming'); l.el.innerHTML = MD.render(b.text); }
        else appendAi(mdEl(b.text), ts);
        S.turnTexts.push(b.text);
        S.log.push({ role: 'assistant', text: b.text });
      } else if (b.type === 'thinking' || b.type === 'redacted_thinking') {
        const l = !fromHistory && takeLive('thinking');
        const text = b.thinking || '';
        if (l) finishThinking(l.el, text || l.text, l.t0);
        else if (text) appendAi(thinkingEl(text, false), ts);
      } else if (b.type === 'tool_use' || b.type === 'server_tool_use') {
        if (!S.cards.has(b.id)) addToolCard(b, ts);
      }
    }
    if (m.message && m.message.usage && !fromHistory) { S.usage = m.message.usage; updateStatus(); }
    if (!fromHistory && m.message && m.message.stop_reason === 'max_tokens') {
      const row = h('div', { class: 'warn-row' }, `<span class="wdot"></span><span><b>回答被截断了</b>（达到单次输出长度上限）</span><button class="btn sm">继续输出</button>`);
      $('button', row).addEventListener('click', () => { row.remove(); if (S.busy) S.queue.push({ text: '继续', images: [], files: [] }), renderQueue(); else doSend('继续', [], []); });
      append(row);
    }
    scrollBottom();
  }
  function onUser(m, fromHistory) {
    const content = m.message && m.message.content;
    if (m.parent_tool_use_id && !fromHistory) return;
    if (typeof content === 'string') { if (fromHistory) addUserBubble(content); return; }
    if (!Array.isArray(content)) return;
    const texts = [], imgs = [], files = [];
    for (const b of content) {
      if (b.type === 'tool_result') setToolResult(b, m);
      else if (b.type === 'text' && fromHistory && parseAttachmentBlock(b.text)) files.push(...parseAttachmentBlock(b.text));
      else if (b.type === 'text' && fromHistory && !/^<(system-reminder|command-|local-command)/.test(b.text.trim())) texts.push(b.text);
      else if (b.type === 'image' && fromHistory && b.source && b.source.data) imgs.push({ mime: b.source.media_type, data: b.source.data });
    }
    let t = texts.join('\n');
    if (files.length && (t === '请查看附件')) t = '';
    if (texts.length || imgs.length || files.length) addUserBubble(t, imgs, files);
  }
  function onResult(m) {
    for (const l of S.live.splice(0)) {
      l.el.classList.remove('streaming');
      if (l.kind === 'thinking') finishThinking(l.el, l.text, l.t0);
      else if (!l.text.trim()) l.el.remove();
    }
    const elapsed = S.busySince ? Date.now() - S.busySince : m.duration_ms;
    setBusy(false);
    let delta = 0;
    if (typeof m.total_cost_usd === 'number') { delta = m.total_cost_usd - (S.lastTotalCost || 0); S.lastTotalCost = m.total_cost_usd; S.cost = m.total_cost_usd; }
    if (m.modelUsage) {
      const wins = Object.values(m.modelUsage).map((u) => u.contextWindow || 0).filter(Boolean);
      if (wins.length) S.contextWindow = Math.max(...wins);
    }
    if (m.is_error || (m.subtype && m.subtype !== 'success')) {
      const txt = m.result || (m.errors && m.errors.join('\n')) || m.subtype;
      if (txt && !S.interrupted && !/interrupt|ede_diagnostic/i.test(String(txt))) addError('出错了：' + txt, { retry: true });
      for (const g of S.turnGroups || []) updateGroup(g);
      S.turnGroups = [];
    } else if (m.duration_ms) {
      if (!S.interrupted) foldTurnGroups();
      const chg = changedFilesCard();
      if (chg) append(chg);
      const meta = h('div', { class: 'turn-meta' });
      const parts = [`<span class="ok-ico">${ICON('check', 13)}</span><span>完成</span>`, `<span>${fmtDur(m.duration_ms || elapsed)}</span>`];
      if (m.num_turns > 1) parts.push(`<span>${m.num_turns} 轮</span>`);
      if (delta > 0) parts.push(`<span>$${delta.toFixed(4)}</span>`);
      meta.innerHTML = parts.join('<span class="dot"></span>');
      const texts = S.turnTexts.slice();
      if (texts.length) {
        const acts = h('div', { class: 'msg-actions' });
        const cp = h('button', { title: '复制回复' }, ICON('copy', 13) + '复制');
        cp.addEventListener('click', () => copyText(texts.join('\n\n')));
        acts.appendChild(cp);
        meta.appendChild(acts);
      }
      const lt = S.lastTurn;
      if (lt) {
        const acts = $('.msg-actions', meta) || meta.appendChild(h('div', { class: 'msg-actions' }));
        const rg = h('button', { title: '把上一条消息再发一次，让 Claude 重新回答' }, ICON('retry', 13) + '重新生成');
        rg.addEventListener('click', () => { if (S.busy) return toast('Claude 正在工作，稍后再试'); doSend(lt.text, lt.images, lt.files); });
        acts.appendChild(rg);
      }
      $$('.turn-meta.latest').forEach((x) => x.classList.remove('latest'));
      meta.classList.add('latest');
      append(meta);
      notifyDone(texts.join(' '));
    }
    S.needAiHead = true;
    S.interrupted = false;
    updateStatus();
    loadSessions();
    $$('.tool-st.run').forEach((e) => { e.className = 'tool-st ok'; e.innerHTML = ICON('check', 14); });
    if (S.touched) { S.touched = false; refreshTreeSoft(); }
    loadGit();
    setTimeout(flushQueue, 50);
  }
  function changedFilesCard() {
    const list = [...(S.turnEdits || new Map()).values()].filter((f) => !f.els.every((el) => $('.tool-st.err', el)));
    S.turnEdits = new Map();
    if (!list.length) return null;
    const add = list.reduce((a, f) => a + f.add, 0), del = list.reduce((a, f) => a + f.del, 0);
    const el = h('div', { class: 'chg' + (list.length > 4 ? ' collapsed' : '') });
    el.innerHTML = `<div class="chg-head"><span class="chg-ico">${ICON('files', 15)}</span><b>${list.length === 1 ? '已修改 ' + esc(baseName(list[0].path)) : list.length + ' 个文件已更改'}</b><span class="stat"><span class="a">+${add}</span><span class="d">-${del}</span></span></div>
      <div class="chg-list">${list.map((f) => `<div class="chg-row" data-path="${esc(f.path)}">${FILE_BADGE(baseName(f.path))}<span class="nm">${esc(baseName(f.path))}</span><span class="dir">${esc(relPath(dirName(f.path)) === relPath(S.cwd) ? '' : relPath(dirName(f.path)))}</span><span class="stat"><span class="a">+${f.add}</span><span class="d">-${f.del}</span></span></div>`).join('')}</div>
      ${list.length > 4 ? `<button class="chg-more">展开全部 ${list.length} 个文件</button>` : ''}`;
    el.addEventListener('click', (e) => {
      const row = e.target.closest('.chg-row');
      if (row) { openFile(row.dataset.path); return; }
      if (e.target.closest('.chg-head') && list.length === 1) { openFile(list[0].path); return; }
      if (e.target.closest('.chg-more')) { el.classList.remove('collapsed'); e.target.remove(); }
    });
    return el;
  }
  async function refreshTreeSoft() {
    if ($('#file-search').value.trim()) return;
    await loadTree();
  }
  function notifyDone(text) {
    if (!P.notify || !document.hidden || !window.Notification || Notification.permission !== 'granted') return;
    try { new Notification('Claude 已完成', { body: (text || '任务完成').replace(/\s+/g, ' ').slice(0, 120), tag: 'claude-studio' }); } catch {}
  }

  // ================= 工具卡片 =================
  function toolSummary(name, inp = {}) {
    const fp = inp.file_path || inp.notebook_path || inp.path;
    switch (name) {
      case 'Bash': case 'PowerShell': return esc(inp.description ? `${inp.description}` : inp.command || '');
      case 'Read': {
        const r = inp.offset || inp.limit ? ` <span style="color:var(--text3)">L${inp.offset || 1}${inp.limit ? '-' + ((inp.offset || 1) + inp.limit - 1) : ''}</span>` : '';
        return fp ? `<span class="fp" data-path="${esc(fp)}">${esc(relPath(fp))}</span>${r}` : '';
      }
      case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit': {
        let stat = '';
        if (name === 'Edit') { const s = diffStat(diffOps(inp.old_string, inp.new_string)); stat = `<span class="stat"><span class="a">+${s.add}</span><span class="d">-${s.del}</span></span>`; }
        else if (name === 'Write') stat = `<span class="stat"><span class="a">+${(inp.content || '').split('\n').length}</span></span>`;
        else if (name === 'MultiEdit') { let a = 0, d = 0; for (const e of inp.edits || []) { const s = diffStat(diffOps(e.old_string, e.new_string)); a += s.add; d += s.del; } stat = `<span class="stat"><span class="a">+${a}</span><span class="d">-${d}</span></span>`; }
        return fp ? `<span class="fp" data-path="${esc(fp)}">${esc(relPath(fp))}</span>${stat}` : '';
      }
      case 'Glob': return esc(inp.pattern || '');
      case 'Grep': return esc(`"${inp.pattern || ''}"` + (inp.path ? ` 于 ${relPath(inp.path)}` : '') + (inp.glob ? ` (${inp.glob})` : ''));
      case 'WebFetch': return esc(inp.url || '');
      case 'WebSearch': return esc(inp.query || '');
      case 'Task': case 'Agent': return esc(inp.description || inp.prompt || '');
      case 'Skill': return esc(inp.skill || inp.command || '');
      case 'TodoWrite': { const t = inp.todos || []; return esc(`${t.filter((x) => x.status === 'completed').length}/${t.length} 已完成`); }
      default: { const s = JSON.stringify(inp); return esc(s.length > 140 ? s.slice(0, 140) + '…' : s); }
    }
  }
  function diffOps(oldS = '', newS = '') {
    const a = String(oldS).split('\n'), b = String(newS).split('\n');
    if (!oldS) return b.map((s) => ({ t: 'add', s }));
    if (a.length * b.length > 250000) return [...a.map((s) => ({ t: 'del', s })), ...b.map((s) => ({ t: 'add', s }))];
    const n = a.length, m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { ops.push({ t: 'ctx', s: a[i] }); i++; j++; }
      else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { ops.push({ t: 'add', s: b[j] }); j++; }
      else { ops.push({ t: 'del', s: a[i] }); i++; }
    }
    return ops;
  }
  const diffStat = (ops) => ({ add: ops.filter((o) => o.t === 'add').length, del: ops.filter((o) => o.t === 'del').length });
  function editStat(name, inp) {
    if (name === 'Edit') return diffStat(diffOps(inp.old_string, inp.new_string));
    if (name === 'Write') return { add: String(inp.content || '').split('\n').length, del: 0 };
    if (name === 'MultiEdit') { let add = 0, del = 0; for (const e of inp.edits || []) { const st = diffStat(diffOps(e.old_string, e.new_string)); add += st.add; del += st.del; } return { add, del }; }
    return null;
  }
  function diffHtml(oldS, newS, maxLines = 600) {
    const ops = diffOps(oldS, newS);
    let out = '', shown = 0;
    for (let k = 0; k < ops.length && shown < maxLines; k++) {
      const o = ops[k];
      if (o.t === 'ctx') {
        // 折叠较长的未改动区域，只保留改动附近 3 行
        let e = k; while (e < ops.length && ops[e].t === 'ctx') e++;
        const run = e - k, keepHead = k === 0 ? 0 : 3, keepTail = e === ops.length ? 0 : 3;
        if (run > keepHead + keepTail + 1) {
          for (let x = k; x < k + keepHead; x++) { out += `<div class="ctx">  ${esc(ops[x].s)}</div>`; shown++; }
          out += `<div class="gap">⋯ ${run - keepHead - keepTail} 行未改动 ⋯</div>`;
          for (let x = e - keepTail; x < e; x++) { out += `<div class="ctx">  ${esc(ops[x].s)}</div>`; shown++; }
          k = e - 1;
          continue;
        }
        out += `<div class="ctx">  ${esc(o.s)}</div>`;
      } else out += `<div class="${o.t}">${o.t === 'add' ? '+' : '-'} ${esc(o.s)}</div>`;
      shown++;
    }
    if (shown >= maxLines) out += '<div class="gap">⋯ 内容较长，已截断 ⋯</div>';
    return out;
  }
  function toolInputHtml(name, inp = {}) {
    if (name === 'Edit') return `<div class="diff">${diffHtml(inp.old_string, inp.new_string)}</div>`;
    if (name === 'MultiEdit') return (inp.edits || []).map((e) => `<div class="diff">${diffHtml(e.old_string, e.new_string)}</div>`).join('<div style="height:8px"></div>');
    if (name === 'Write') return `<div class="diff">${diffHtml('', inp.content || '', 400)}</div>`;
    if (name === 'Bash' || name === 'PowerShell') return `<pre class="out"><span class="prompt">${name === 'Bash' ? '$' : 'PS>'} </span>${esc(inp.command || '')}</pre>`;
    if (name === 'TodoWrite') return todosHtml(inp.todos);
    if (name === 'Task' || name === 'Agent') return `<pre class="out">${esc(inp.prompt || '')}</pre>`;
    return kvHtml(inp);
  }
  // 通用参数展示：键值对，比原始 JSON 更易读
  const KEY_ZH = { file_path: '文件', path: '路径', pattern: '模式', glob: '文件过滤', url: '网址', query: '查询', prompt: '提示', offset: '起始行', limit: '行数', output_mode: '输出方式', description: '说明', skill: '技能', args: '参数', type: '类型', '-i': '忽略大小写', '-n': '显示行号' };
  function kvHtml(inp = {}) {
    const keys = Object.keys(inp || {});
    if (!keys.length) return '<pre class="out">（无参数）</pre>';
    return `<div class="kv">${keys.map((k) => {
      const v = inp[k];
      const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
      const isPath = /path$/.test(k) && typeof v === 'string';
      return `<div class="kv-k">${esc(KEY_ZH[k] || k)}</div><div class="kv-v${isPath ? ' fp' : ''}"${isPath ? ` data-path="${esc(v)}"` : ''}>${esc(isPath ? relPath(v) : s)}</div>`;
    }).join('')}</div>`;
  }
  function todosHtml(todos = []) {
    return `<div class="todos">${todos.map((t) => `<div class="todo ${['pending', 'in_progress', 'completed'].includes(t.status) ? t.status : 'pending'}"><span class="box">${t.status === 'completed' ? ICON('check', 10) : ''}</span><span>${esc(t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content)}</span></div>`).join('')}</div>`;
  }
  function addToolCard(b, ts) {
    const name = b.name;
    if (name === 'AskUserQuestion' || name === 'ExitPlanMode') { S.cards.set(b.id, { el: null, name, input: b.input }); return; }
    const [icon, label, cls] = toolMeta(name);
    const el = h('div', { class: 'tool' + (name === 'TodoWrite' ? ' todo-card' : '') });
    el.dataset.cat = CAT_OF_CLS[cls] || 'other';
    const fpath = b.input && (b.input.file_path || b.input.notebook_path);
    if (fpath && (el.dataset.cat === 'read' || el.dataset.cat === 'edit')) el.dataset.fp = fpath;
    const stat = editStat(name, b.input || {});
    if (stat) { el.dataset.add = stat.add; el.dataset.del = stat.del; }
    el.innerHTML = `<div class="tool-head"><span class="tool-ico ${cls}">${ICON(icon, 14)}</span><span class="tool-name">${esc(label)}</span><span class="tool-sum">${toolSummary(name, b.input)}</span><span class="tool-st run"></span><span class="tool-chev">${ICON('chevR', 13)}</span></div>
      <div class="tool-body"><div class="tool-sec in">${toolInputHtml(name, b.input)}</div></div>`;
    $('.tool-head', el).addEventListener('click', (e) => {
      const fp = e.target.closest('.fp');
      if (fp) { e.stopPropagation(); openFile(fp.dataset.path); return; }
      el.classList.toggle('open');
    });
    if (name === 'TodoWrite' || ((name === 'Edit' || name === 'MultiEdit') && !S.loadingHistory)) el.classList.add('open');
    if (name === 'Task' || name === 'Agent') $('.tool-body', el).appendChild(h('div', { class: 'sub-acts' }));
    appendAi(el, ts);
    S.cards.set(b.id, { el, name, input: b.input });
    if (stat && fpath && !S.loadingHistory) {
      const prev = S.turnEdits.get(fpath.toLowerCase()) || { path: fpath, add: 0, del: 0, els: [], write: false };
      prev.add += stat.add; prev.del += stat.del; prev.els.push(el); if (name === 'Write') prev.write = true;
      S.turnEdits.set(fpath.toLowerCase(), prev);
    }
    if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell'].includes(name)) S.touched = true;
    setWork(`正在${label}…`);
    S.log.push({ role: 'tool', text: `${label} ${toolSummary(name, b.input).replace(/<[^>]+>/g, '')}` });
  }
  function addSubAct(card, b) {
    if (!card.el) return;
    let box = $('.sub-acts', card.el);
    if (!box) { box = h('div', { class: 'sub-acts' }); $('.tool-body', card.el).appendChild(box); }
    const [icon, label] = toolMeta(b.name);
    const div = h('div', { class: 'sa' }, `${ICON(icon, 12)}<b>${esc(label)}</b><span>${toolSummary(b.name, b.input).replace(/<[^>]+>/g, '')}</span>`);
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    $('.tool-sum', card.el).textContent = `${card.input.description || ''} · ${box.children.length} 步`;
  }
  function resultText(c) {
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map((x) => (x.type === 'text' ? x.text : x.type === 'image' ? '[图片]' : '')).join('\n');
    return JSON.stringify(c);
  }
  function setToolResult(b) {
    const card = S.cards.get(b.tool_use_id);
    if (!card || !card.el) return;
    const st = $('.tool-st', card.el);
    st.className = 'tool-st ' + (b.is_error ? 'err' : 'ok');
    st.innerHTML = ICON(b.is_error ? 'x' : 'check', 14);
    let text = resultText(b.content);
    const body = $('.tool-body', card.el);
    const skipOut = !b.is_error && ['Edit', 'MultiEdit', 'Write', 'TodoWrite'].includes(card.name);
    if (!skipOut && text) {
      if (card.name === 'Read' && !b.is_error) text = text.replace(/^\s*\d+→/gm, '');
      if (text.length > 20000) text = text.slice(0, 20000) + '\n…（已截断）';
      const sec = h('div', { class: 'tool-sec' }, `<div class="lbl">${b.is_error ? '错误' : '输出'}</div><pre class="out${b.is_error ? ' err' : ''}"></pre>`);
      $('pre', sec).textContent = text;
      const sub = $('.sub-acts', body);
      body.insertBefore(sec, sub || null);
      if (b.is_error && !S.loadingHistory) card.el.classList.add('open');
    }
    if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(card.name) && !b.is_error) refreshOpenFile(card.input.file_path || card.input.notebook_path);
    updateGroup(card.el.closest('.pgroup'));
  }

  // ================= 权限确认 / 提问 =================
  function onControl(m) {
    const r = m.request || {};
    if (r.subtype !== 'can_use_tool') return;
    const rid = m.request_id;
    if (S.pendingPerms.has(rid) || $(`[data-rid="${rid}"]`)) return;
    let el;
    if (r.tool_name === 'AskUserQuestion') el = questionCard(rid, r);
    else if (r.tool_name === 'ExitPlanMode') el = planCard(rid, r);
    else el = permCard(rid, r);
    el.dataset.rid = rid;
    S.pendingPerms.set(rid, el);
    appendAi(el);
    // 输入框里没有正在写的内容时，把焦点交给卡片，方便直接按 Enter / Esc
    if (r.tool_name !== 'AskUserQuestion' && r.tool_name !== 'ExitPlanMode' && !(document.activeElement === ta && ta.value.trim()) && !document.activeElement.closest('.cm-editor, #editor-body, input, .modal')) el.focus({ preventScroll: true });
    for (const g of S.turnGroups || []) updateGroup(g);
    setWork('等待你的确认…');
    S._stick = true;
    scrollBottom(true);
    if (document.hidden && window.Notification && Notification.permission === 'granted') {
      try { new Notification('Claude 需要你的确认', { body: toolMeta(r.tool_name)[1], tag: 'claude-studio-perm' }); } catch {}
    }
  }
  function permCard(rid, r) {
    const name = r.tool_name;
    const label = toolMeta(name)[1];
    const el = h('div', { class: 'perm' });
    el.innerHTML = `<div class="ph">${ICON('shield', 16)}<span>需要你的许可：${esc(r.display_name || label)}</span></div>
      ${r.description || r.title ? `<div class="pd">${esc(r.title || r.description)}</div>` : ''}
      <div class="pin">${toolInputHtml(name, r.input)}</div>
      <div class="pa"><button class="btn primary sm" data-a="allow">${ICON('check', 14)}允许</button>
      ${r.permission_suggestions && r.permission_suggestions.length ? `<button class="btn sm" data-a="always">始终允许</button>` : ''}
      <button class="btn sm danger" data-a="deny">拒绝</button>
      <input class="other" placeholder="或者告诉 Claude 应该怎么做…"></div>`;
    const inp = $('input.other', el);
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-a]');
      const a = btn && btn.dataset.a;
      if (a === 'allow') answerPerm(rid, el, true, { updatedInput: r.input });
      else if (a === 'always') answerPerm(rid, el, true, { updatedInput: r.input, updatedPermissions: r.permission_suggestions }, '已允许，并记住此规则');
      else if (a === 'deny') answerPerm(rid, el, false, { message: inp.value.trim() || undefined });
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && inp.value.trim()) answerPerm(rid, el, false, { message: inp.value.trim() }, '已拒绝：' + inp.value.trim()); });
    $('.ph', el).appendChild(h('span', { class: 'keyhint', title: '卡片获得焦点时可用（点一下卡片空白处）' }, '<kbd>Enter</kbd> 允许 <kbd>Esc</kbd> 拒绝'));
    el.tabIndex = 0;
    el.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || e.target.closest('input, textarea')) return;
      if (e.key === 'Enter') { e.preventDefault(); answerPerm(rid, el, true, { updatedInput: r.input }); ta.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answerPerm(rid, el, false, {}); ta.focus(); }
    });
    return el;
  }
  function questionCard(rid, r) {
    const qs = (r.input && r.input.questions) || [];
    const el = h('div', { class: 'perm' });
    el.innerHTML = `<div class="ph">${ICON('help', 16)}<span>Claude 想问你${qs.length > 1 ? '几个问题' : '一个问题'}</span></div>`;
    const answers = {};
    qs.forEach((q) => {
      const box = h('div', { class: 'q' }, `<div class="qh">${esc(q.question)}<small>${q.multiSelect ? '可多选' : ''}</small></div><div class="opts"></div>`);
      const opts = $('.opts', box);
      const sel = new Set();
      const sync = () => { answers[q.question] = [...sel].join(', '); };
      (q.options || []).forEach((o) => {
        const b = h('button', { class: 'opt' + (q.multiSelect ? ' multi' : '') }, `<span class="radio"></span><div><div>${esc(o.label)}</div>${o.description ? `<div class="od">${esc(o.description)}</div>` : ''}</div>`);
        b.addEventListener('click', () => {
          if (!q.multiSelect) { sel.clear(); $$('.opt', opts).forEach((x) => x.classList.remove('sel')); }
          if (sel.has(o.label)) { sel.delete(o.label); b.classList.remove('sel'); } else { sel.add(o.label); b.classList.add('sel'); }
          other.value = ''; sync();
        });
        opts.appendChild(b);
      });
      const other = h('input', { class: 'other', placeholder: '其他（自己填写）…' });
      other.addEventListener('input', () => { if (other.value.trim()) { sel.clear(); $$('.opt', opts).forEach((x) => x.classList.remove('sel')); answers[q.question] = other.value.trim(); } else sync(); });
      box.appendChild(other);
      el.appendChild(box);
    });
    const pa = h('div', { class: 'pa' }, `<button class="btn primary sm" data-a="ok">${ICON('check', 14)}提交回答</button><button class="btn sm" data-a="skip">跳过</button>`);
    el.appendChild(pa);
    pa.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-a]');
      const a = btn && btn.dataset.a;
      if (a === 'ok') {
        const missing = qs.filter((q) => !answers[q.question]);
        if (missing.length) { toast('还有问题没回答', 'err'); return; }
        answerPerm(rid, el, true, { updatedInput: { ...r.input, answers } }, '已回答：' + Object.values(answers).join(' / '));
      } else if (a === 'skip') answerPerm(rid, el, false, { message: '用户跳过了这些问题，请按你的最佳判断继续。' }, '已跳过');
    });
    return el;
  }
  function planCard(rid, r) {
    const el = h('div', { class: 'perm' });
    el.innerHTML = `<div class="ph">${ICON('map', 16)}<span>Claude 制定了一个计划</span></div><div class="plan md">${MD.render((r.input && r.input.plan) || '（计划内容见上方）')}</div>
      <div class="pa"><button class="btn primary sm" data-a="go">${ICON('rocket', 14)}批准并开始执行</button><button class="btn sm" data-a="no">继续规划</button>
      <input class="other" placeholder="修改意见…"></div>`;
    const inp = $('input.other', el);
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-a]');
      const a = btn && btn.dataset.a;
      if (a === 'go') {
        answerPerm(rid, el, true, { updatedInput: r.input }, '已批准计划');
        if (S.mode === 'plan') setMode('acceptEdits');
      } else if (a === 'no') answerPerm(rid, el, false, { message: inp.value.trim() || '用户希望继续完善计划，暂不执行。' }, '继续规划');
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && inp.value.trim()) answerPerm(rid, el, false, { message: inp.value.trim() }, '修改意见：' + inp.value.trim()); });
    return el;
  }
  async function answerPerm(rid, el, allow, extra = {}, resText) {
    if (!S.pendingPerms.has(rid)) return;
    finishPerm(rid, el, allow, resText);
    setWork('Claude 正在工作…');
    try { await api('/api/agent/permission', { id: S.agent, request_id: rid, allow, ...extra }); }
    catch (e) { toast('发送失败：' + e.message, 'err'); }
  }
  function finishPerm(rid, el, allow, resText) {
    S.pendingPerms.delete(rid);
    el.classList.add('done');
    if (!$('.res', el)) el.appendChild(h('div', { class: 'res ' + (allow ? 'ok' : 'no') }, ICON(allow ? 'check' : 'x', 14) + esc(resText || (allow ? '已允许' : '已拒绝'))));
  }

  // ================= 输入框：@ 文件 和 / 命令 =================
  const ta = $('#input');
  function autoGrow() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'; }
  let popup = { items: [], sel: 0, kind: null, start: 0 };
  function hidePopup() { $('#popup').classList.add('hidden'); popup.kind = null; }
  function showPopup(items, kind, start) {
    popup = { items, sel: 0, kind, start };
    const el = $('#popup');
    if (!items.length) return hidePopup();
    el.innerHTML = `<div class="p-head">${kind === 'slash' ? '命令' : '文件'}</div>`;
    items.forEach((it, i) => {
      const d = h('div', { class: 'pi' + (i === 0 ? ' sel' : '') }, `<span class="pi-ico">${it.icon}</span><span class="a">${esc(it.a)}</span><span class="b">${esc(it.b || '')}</span>`);
      d.addEventListener('mousedown', (e) => { e.preventDefault(); pickPopup(i); });
      d.addEventListener('mousemove', () => { if (popup.sel !== i) { popup.sel = i; $$('#popup .pi').forEach((x, k) => x.classList.toggle('sel', k === i)); } });
      el.appendChild(d);
    });
    el.classList.remove('hidden');
  }
  function pickPopup(i) {
    const it = popup.items[i];
    if (!it) return;
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, popup.start), after = ta.value.slice(pos);
    ta.value = before + it.insert + after;
    const c = before.length + it.insert.length;
    ta.setSelectionRange(c, c);
    hidePopup();
    autoGrow();
    updateSendBtn();
    ta.focus();
  }
  let popT;
  function updatePopup() {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const slash = before.match(/^\/([\w:-]*)$/);
    const at = before.match(/(?:^|\s)@([^\s@]*)$/);
    clearTimeout(popT);
    if (slash) {
      const q = slash[1].toLowerCase();
      const cmds = [{ name: 'clear', description: '开始新对话' }, ...S.commands].filter((c, i, arr) => c.name.toLowerCase().includes(q) && arr.findIndex((x) => x.name === c.name) === i).slice(0, 40);
      showPopup(cmds.map((c) => ({ icon: ICON('slash', 14), a: '/' + c.name, b: c.description, insert: '/' + c.name + ' ' })), 'slash', 0);
    } else if (at && S.cwd) {
      const q = at[1];
      const start = pos - q.length - 1;
      popT = setTimeout(async () => {
        const r = await api(`/api/search-files?root=${encodeURIComponent(S.cwd)}&q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
        showPopup(r.items.slice(0, 30).map((f) => { const rel = relPath(f.path).replace(/\\/g, '/'); return { icon: FILE_BADGE(f.name), a: f.name, b: relPath(dirName(f.path)), insert: '@' + rel + ' ' }; }), 'at', start);
      }, 100);
    } else hidePopup();
  }
  ta.addEventListener('input', () => { autoGrow(); updatePopup(); updateSendBtn(); });
  ta.addEventListener('keydown', (e) => {
    if (popup.kind && !$('#popup').classList.contains('hidden')) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        popup.sel = (popup.sel + (e.key === 'ArrowDown' ? 1 : -1) + popup.items.length) % popup.items.length;
        $$('#popup .pi').forEach((x, i) => x.classList.toggle('sel', i === popup.sel));
        $$('#popup .pi')[popup.sel].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickPopup(popup.sel); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hidePopup(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) sendMessage(); }
    else if (e.key === 'ArrowUp' && !ta.value && S.lastSent) { e.preventDefault(); ta.value = S.lastSent; autoGrow(); updateSendBtn(); }
  });
  ta.addEventListener('blur', () => setTimeout(hidePopup, 150));
  function insertMention(p) {
    const rel = relPath(p).replace(/\\/g, '/');
    const s = ta.selectionStart;
    const pre = ta.value.slice(0, s);
    ta.setRangeText((pre && !/\s$/.test(pre) ? ' ' : '') + '@' + rel + ' ', s, ta.selectionEnd, 'end');
    autoGrow();
    updateSendBtn();
    ta.focus();
    toast('已引用 ' + rel, 'ok', 1400);
  }
  $('#mention-btn').addEventListener('click', () => {
    const s = ta.selectionStart;
    const pre = ta.value.slice(0, s);
    ta.setRangeText((pre && !/\s$/.test(pre) ? ' ' : '') + '@', s, ta.selectionEnd, 'end');
    ta.focus();
    updatePopup();
  });

  // ---- 附件：图片 / 任意文件 / 长文本 ----
  // 图片作为图像块直接发给模型；其他文件优先用真实路径（资源管理器里复制的文件可以从系统剪贴板拿到路径），
  // 拿不到路径时（拖入、从网页复制）上传一份到 ~/.claude-studio/uploads。
  // 小文本文件发送时把内容一起带上，省一次工具调用；大文件 / 二进制只给路径，由 Claude 用 Read 读取（Read 支持 PDF、图片、notebook）。
  const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const LONG_PASTE_CHARS = 10000, LONG_PASTE_LINES = 200;
  const INLINE_MAX = 48 * 1024;
  const IMG_MAX = 8 * 1024 * 1024, IMG_COUNT_MAX = 20;
  let attSeq = 0;
  function attPending() { return S.files.some((f) => f.uploading) || S.imgReading > 0; }
  function addImageFile(file) {
    if (!file.type.startsWith('image/') || /svg/.test(file.type)) return false;
    if (file.size > IMG_MAX) return false; // 太大的图片当作普通文件附件
    if (S.images.length >= IMG_COUNT_MAX) { toast('一条消息最多 ' + IMG_COUNT_MAX + ' 张图片', 'err'); return true; }
    S.imgReading = (S.imgReading || 0) + 1;
    updateSendBtn();
    const rd = new FileReader();
    rd.onload = () => {
      S.imgReading--;
      const url = rd.result;
      if (!S.images.some((i) => i.url === url)) S.images.push({ mime: file.type, data: url.split(',')[1], url, name: file.name });
      renderAttachments();
    };
    rd.onerror = () => { S.imgReading--; toast('读取图片失败', 'err'); updateSendBtn(); };
    rd.readAsDataURL(file);
    return true;
  }
  function addFileEntry(info) {
    if (info.path && S.files.some((f) => f.path && f.path.toLowerCase() === info.path.toLowerCase())) { toast('已经添加过 ' + baseName(info.path)); return null; }
    const f = Object.assign({ id: ++attSeq }, info);
    S.files.push(f);
    renderAttachments();
    return f;
  }
  async function uploadFile(file, name) {
    name = name || file.name || 'file';
    if (file.size > 100 * 1024 * 1024) { toast(name + ' 超过 100MB，无法添加', 'err'); return; }
    if (S.files.some((f) => f.srcKey && f.srcKey === name + '|' + file.size + '|' + file.lastModified)) { toast('已经添加过 ' + name); return; }
    const f = addFileEntry({ name, size: file.size, uploading: true, srcKey: name + '|' + file.size + '|' + file.lastModified });
    if (!f) return;
    try {
      const r = await fetch('/api/upload?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.statusText);
      Object.assign(f, j, { uploading: false });
    } catch (e) {
      S.files = S.files.filter((x) => x !== f);
      toast('添加 ' + name + ' 失败：' + e.message, 'err');
    }
    renderAttachments();
  }
  // 处理一批 File（粘贴 / 拖入 / 选择）。dirs：浏览器标记为文件夹的条目；fromClipboard：先尝试拿剪贴板里的真实路径
  async function addFiles(files, { fromClipboard = false, dirs = new Set() } = {}) {
    if (!files.length) return;
    let real = [];
    // 截图粘贴时剪贴板里只有位图，没有文件列表，不必去问
    if (fromClipboard && !(files.length === 1 && files[0].name === 'image.png')) {
      real = (await api('/api/clipboard-files').catch(() => ({ items: [] }))).items || [];
    }
    const byName = new Map(real.map((r) => [r.name.toLowerCase(), r]));
    for (const file of files) {
      const r = byName.get((file.name || '').toLowerCase());
      if (r && r.dir) { addFileEntry(r); continue; }
      if (dirs.has(file)) { toast('浏览器拿不到文件夹 “' + file.name + '” 的路径：可以在资源管理器里复制后粘贴，或从左侧文件树拖入'); continue; }
      if (file.type.startsWith('image/') && addImageFile(file)) continue;
      if (r) addFileEntry(r);
      else uploadFile(file);
    }
  }
  function addPastedText(text) {
    if (text.length > 256 * 1024) {
      // 特别大的文本存成文件，只把路径交给模型
      uploadFile(new File([text], 'pasted-' + Date.now() + '.txt', { type: 'text/plain' }), '粘贴的文本.txt');
      return;
    }
    addFileEntry({ name: '粘贴的文本', paste: true, content: text, size: new Blob([text]).size, lines: text.split('\n').length, text: true });
  }
  function fileMeta(f) {
    if (f.uploading) return '正在添加…';
    if (f.dir) return '文件夹';
    if (f.paste) return f.lines + ' 行 · ' + fmtSize(f.size || 0);
    if (f.sizeLabel) return f.sizeLabel;
    const ext = (f.name.includes('.') ? f.name.split('.').pop() : '').toUpperCase().slice(0, 8);
    return (ext ? ext + ' · ' : '') + (f.text && f.lines ? f.lines + ' 行 · ' : '') + fmtSize(f.size || 0);
  }
  function fileChip(f, { removable = false } = {}) {
    const icon = f.uploading ? '<span class="spin"></span>' : f.dir ? '<span class="fb plain">' + ICON('folder', 16) + '</span>' : f.paste ? '<span class="fb plain">' + ICON('fileText', 16) + '</span>' : FILE_BADGE(f.name);
    const el = h('div', { class: 'file-chip' + (f.uploading ? ' loading' : '') + (removable ? '' : ' ro'), title: f.path || f.name },
      '<span class="fc-ico">' + icon + '</span><span class="fc-main"><span class="fc-name">' + esc(f.name) + '</span><span class="fc-meta">' + esc(fileMeta(f)) + '</span></span>' +
      (removable ? '<button class="rm" title="移除">' + ICON('x', 11) + '</button>' : '') + (f.uploading ? '<i class="prog"></i>' : ''));
    el.addEventListener('click', (e) => {
      if (e.target.closest('.rm') || f.uploading) return;
      if (f.paste) {
        previewText(f.name, f.content || '', removable ? () => { S.files = S.files.filter((x) => x !== f); renderAttachments(); insertPlain(f.content); } : null);
        return;
      }
      if (!f.path) return;
      if (f.dir) api('/api/open-external', { path: f.path });
      else openFile(f.path);
    });
    return el;
  }
  function insertPlain(text) {
    ta.focus();
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    autoGrow(); updateSendBtn();
  }
  function previewText(title, text, onInline) {
    const box = h('div', { class: 'paste-overlay' }, '<div class="paste-preview"><div class="pp-head"><b></b><span class="spacer"></span><button class="icon-btn sm pp-x" title="关闭">' + ICON('x', 14) + '</button></div><pre class="pp-body"></pre><div class="pp-foot"><span class="spacer"></span></div></div>');
    $('b', box).textContent = title + ' · ' + text.split('\n').length + ' 行 · ' + text.length.toLocaleString() + ' 字符';
    $('pre', box).textContent = text;
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    $('.pp-x', box).addEventListener('click', close);
    box.addEventListener('mousedown', (e) => { if (e.target === box) close(); });
    const cp = h('button', { class: 'btn' }, ICON('copy', 14) + '复制');
    cp.addEventListener('click', () => copyText(text));
    $('.pp-foot', box).appendChild(cp);
    if (onInline) {
      const b = h('button', { class: 'btn primary' }, '改为直接插入输入框');
      b.addEventListener('click', () => { close(); onInline(); });
      $('.pp-foot', box).appendChild(b);
    }
    document.body.appendChild(box);
  }
  function renderAttachments() {
    const el = $('#attachments');
    el.innerHTML = '';
    S.images.forEach((img, i) => {
      const d = h('div', { class: 'att' }, '<img src="' + img.url + '"><button class="rm" title="移除">' + ICON('x', 11) + '</button>');
      $('.rm', d).addEventListener('click', () => { S.images.splice(i, 1); renderAttachments(); });
      $('img', d).addEventListener('click', () => lightbox(img.url));
      el.appendChild(d);
    });
    for (const f of S.files) {
      const c = fileChip(f, { removable: true });
      $('.rm', c).addEventListener('click', () => { S.files = S.files.filter((x) => x !== f); renderAttachments(); });
      el.appendChild(c);
    }
    updateSendBtn();
  }
  // 发送时把附件整理成单独的文本块：<studio-attachments> 里列出路径，小文本文件附上内容
  const ATT_TAG = 'studio-attachments';
  async function buildAttachmentBlock(files) {
    if (!files.length) return '';
    const list = [], bodies = [];
    for (const f of files) {
      if (f.paste) { list.push('- 粘贴的文本（' + f.lines + ' 行，内容见下方）'); bodies.push('<pasted-text>\n' + f.content + '\n</pasted-text>'); continue; }
      if (f.dir) { list.push('- 文件夹：' + f.path); continue; }
      let inlined = false;
      if (f.text && (f.size || 0) <= INLINE_MAX) {
        const r = await api('/api/read-text', { path: f.path }).catch(() => null);
        if (r && typeof r.content === 'string') { bodies.push('<file path="' + f.path + '">\n' + r.content + '\n</file>'); inlined = true; }
      }
      list.push('- ' + f.path + '（' + fmtSize(f.size || 0) + (inlined ? '，内容见下方' : '，需要时用 Read 工具读取这个路径') + '）');
    }
    return ['<' + ATT_TAG + '>', '用户随消息附加了以下文件：', ...list, ...bodies, '</' + ATT_TAG + '>'].join('\n');
  }
  // 从历史消息里识别附件块，还原成附件卡片
  function parseAttachmentBlock(t) {
    if (!t || !t.trim().startsWith('<' + ATT_TAG + '>')) return null;
    const files = [];
    const head = t.split(/\n<(?:file |pasted-text>)/)[0];
    for (const m of head.matchAll(/^- (.+)（([^）]*)）$/gm)) {
      const label = m[1];
      if (label.startsWith('粘贴的文本')) {
        const pm = t.match(/<pasted-text>\n([\s\S]*?)\n<\/pasted-text>/);
        const content = pm ? pm[1] : '';
        files.push({ name: '粘贴的文本', paste: true, content, lines: content.split('\n').length, size: content.length, text: true });
      } else if (label.startsWith('文件夹：')) files.push({ name: baseName(label.slice(4)), path: label.slice(4), dir: true });
      else files.push({ name: baseName(label), path: label, sizeLabel: m[2].split('，')[0], text: m[2].includes('内容见下方') });
    }
    return files;
  }
  ta.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    const items = [...(cd.items || [])].filter((i) => i.kind === 'file');
    const files = items.map((i) => i.getAsFile()).filter(Boolean);
    // 从 Excel / Word 复制时剪贴板里同时有文本、HTML 和一张渲染出来的图片：这种情况按文本粘贴
    const plain = cd.getData('text/plain');
    const officeLike = plain && plain.trim() && cd.types.includes('text/html') && files.every((f) => f.type.startsWith('image/') && f.name === 'image.png');
    if (files.length && !officeLike) {
      e.preventDefault();
      const dirs = new Set();
      items.forEach((it, k) => { try { const en = it.webkitGetAsEntry && it.webkitGetAsEntry(); if (en && en.isDirectory && files[k]) dirs.add(files[k]); } catch {} });
      addFiles(files, { fromClipboard: true, dirs });
      return;
    }
    const text = cd.getData('text/plain');
    if (text && (text.length > LONG_PASTE_CHARS || text.split('\n').length > LONG_PASTE_LINES)) {
      e.preventDefault();
      addPastedText(text.replace(/\r\n/g, '\n'));
      toast('长文本已作为附件添加，点击卡片可预览或改回直接插入', 'ok', 3000);
    }
  });
  // 焦点不在输入控件上时粘贴文件，也收进输入框
  document.addEventListener('paste', (e) => {
    if (e.defaultPrevented || (e.target.closest && e.target.closest('input, textarea, [contenteditable], .cm-editor, #editor'))) return;
    const items = [...(e.clipboardData.items || [])].filter((i) => i.kind === 'file');
    if (!items.length) return;
    e.preventDefault();
    addFiles(items.map((i) => i.getAsFile()).filter(Boolean), { fromClipboard: true });
    ta.focus();
  });
  // 整个窗口都可以拖入文件：拖动时显示遮罩
  const composer = $('#composer');
  const dropMask = h('div', { class: 'drop-mask hidden' }, '<div class="dm-box">' + ICON('clip', 26) + '<b>松开以添加附件</b><span>图片直接发给 Claude 查看，其他文件交给它读取 · 单个文件不超过 100MB</span></div>');
  document.body.appendChild(dropMask);
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const isTreeDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('text/x-studio-path');
  const endDrag = () => { dragDepth = 0; dropMask.classList.add('hidden'); composer.classList.remove('drop'); };
  document.addEventListener('dragenter', (e) => {
    if (isTreeDrag(e)) { if (composer.contains(e.target)) composer.classList.add('drop'); return; }
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    dropMask.classList.remove('hidden');
  });
  document.addEventListener('dragover', (e) => {
    if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    else if (isTreeDrag(e) && composer.contains(e.target)) e.preventDefault();
  });
  document.addEventListener('dragleave', (e) => {
    if (isTreeDrag(e)) { if (!composer.contains(e.relatedTarget)) composer.classList.remove('drop'); return; }
    if (!hasFiles(e)) return;
    if (--dragDepth <= 0 || !e.relatedTarget) endDrag();
  });
  document.addEventListener('dragend', endDrag);
  document.addEventListener('drop', (e) => {
    const p = e.dataTransfer && e.dataTransfer.getData('text/x-studio-path');
    if (p) {
      endDrag();
      if (composer.contains(e.target)) { e.preventDefault(); insertMention(p); }
      return;
    }
    if (!hasFiles(e)) return;
    e.preventDefault();
    endDrag();
    const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    const files = [...e.dataTransfer.files];
    const dirs = new Set();
    items.forEach((it, k) => { try { const en = it.webkitGetAsEntry && it.webkitGetAsEntry(); if (en && en.isDirectory && files[k]) dirs.add(files[k]); } catch {} });
    addFiles(files, { dirs });
    ta.focus();
  });
  $('#attach-btn').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });

  // ================= 终端 =================
  // 底部面板里的 PowerShell 终端（行模式：输入一行命令，输出实时流出来；不支持 vim 这类全屏程序）
  const TERMS = [];
  let activeTerm = null;
  const termPanel = $('#term-panel');
  const termHist = JSON.parse(localStorage.getItem('termHistory') || '[]');
  function saveTermHist() { localStorage.setItem('termHistory', JSON.stringify(termHist.slice(-200))); }
  const ANSI_FG = { 30: 'k', 31: 'r', 32: 'g', 33: 'y', 34: 'b', 35: 'm', 36: 'c', 37: 'w', 90: 'k2', 91: 'r', 92: 'g', 93: 'y', 94: 'b', 95: 'm', 96: 'c', 97: 'w' };
  // 把带 ANSI 颜色的文本转成 HTML（只处理颜色和粗体，其余控制序列去掉）
  function ansiHtml(t, state) {
    t = t.replace(/\r\n/g, '\n').replace(/[^\n]*\r(?!\n|$)/g, '').replace(/\r$/, '');
    t = t.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[\d;?]*[A-HJKSTfhlnsu]/g, '');
    let out = '', last = 0, m;
    const re = /\x1b\[([\d;]*)m/g;
    const open = () => (state.fg || state.bold ? `<span class="${[state.fg ? 'a-' + state.fg : '', state.bold ? 'a-bold' : ''].join(' ').trim()}">` : '');
    const close = () => (state.fg || state.bold ? '</span>' : '');
    out += open();
    while ((m = re.exec(t))) {
      out += esc(t.slice(last, m.index)) + close();
      last = re.lastIndex;
      for (const c of (m[1] || '0').split(';').map(Number)) {
        if (c === 0) { state.fg = null; state.bold = false; }
        else if (c === 1) state.bold = true;
        else if (c === 22) state.bold = false;
        else if (c === 39) state.fg = null;
        else if (ANSI_FG[c]) state.fg = ANSI_FG[c];
      }
      out += open();
    }
    return out + esc(t.slice(last).replace(/\x1b/g, '')) + close();
  }
  function termPrompt(t) {
    // 路径太长时只保留最后两级
    const segs = String(t.cwd || '').split('\\').filter(Boolean);
    const p = t.cwd && t.cwd.length > 42 && segs.length > 3 ? segs[0] + '\\…\\' + segs.slice(-2).join('\\') : t.cwd;
    return 'PS ' + p + '>';
  }
  function termAppend(t, html, cls) {
    const sc = $('.term-scroll', t.el);
    const stick = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
    const span = document.createElement('span');
    if (cls) span.className = cls;
    span.innerHTML = html;
    t.out.appendChild(span);
    if (t.out.childNodes.length > 3000) for (let i = 0; i < 400; i++) t.out.firstChild.remove();
    if (stick) sc.scrollTop = sc.scrollHeight;
  }
  function termSync(t) {
    $('.term-prompt', t.el).textContent = t.busy ? '' : termPrompt(t);
    t.input.placeholder = t.busy ? '命令运行中… 这里输入的内容会发给正在运行的程序，Ctrl+C 中断' : '';
    t.el.classList.toggle('busy', t.busy);
    renderTermTabs();
  }
  function termEvent(t, ev) {
    if (ev.seq <= t.seq) return;
    t.seq = ev.seq;
    if (ev.t === 'out') termAppend(t, ansiHtml(ev.d, t.ansi));
    else if (ev.t === 'err') termAppend(t, esc(ev.d.replace(/\r\n/g, '\n')), 'a-r');
    else if (ev.t === 'info') termAppend(t, esc(ev.d), 'term-info');
    else if (ev.t === 'done') {
      t.cwd = ev.cwd || t.cwd;
      if (t.ran && ev.code !== null && ev.code !== 0) termAppend(t, `退出码 ${ev.code}\n`, 'term-exit');
      t.ran = false;
      t.busy = false;
      termSync(t);
    } else if (ev.t === 'exit') {
      t.busy = false;
      termAppend(t, 'PowerShell 已退出，输入命令会自动重新启动\n', 'term-info');
      termSync(t);
    }
  }
  function termConnect(t) {
    if (t.es) t.es.close();
    t.es = new EventSource('/api/term/events?id=' + t.id);
    t.es.onmessage = (e) => { try { termEvent(t, JSON.parse(e.data)); } catch {} };
    t.es.onerror = () => {
      if (t.es.readyState === 2) { termAppend(t, '与终端的连接已断开\n', 'term-info'); t.dead = true; renderTermTabs(); }
    };
  }
  function termView(t) {
    const el = h('div', { class: 'term-view' }, '<div class="term-scroll"><pre class="term-out"></pre><div class="term-line"><span class="term-prompt"></span><textarea class="term-in" rows="1" spellcheck="false" autocomplete="off"></textarea></div></div>');
    t.el = el; t.out = $('.term-out', el); t.input = $('.term-in', el); t.ansi = {}; t.hi = -1;
    const inp = t.input;
    const grow = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 160) + 'px'; };
    inp.addEventListener('input', grow);
    inp.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const cmd = inp.value;
        inp.value = ''; grow();
        termRun(t, cmd);
      } else if (e.key === 'c' && (e.ctrlKey || e.metaKey) && !String(getSelection())) {
        e.preventDefault();
        termInterrupt(t);
      } else if (e.key === 'l' && e.ctrlKey) {
        e.preventDefault(); t.out.innerHTML = '';
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !inp.value.includes('\n')) {
        if (!termHist.length) return;
        e.preventDefault();
        if (e.key === 'ArrowUp') t.hi = t.hi < 0 ? termHist.length - 1 : Math.max(0, t.hi - 1);
        else t.hi = t.hi < 0 ? -1 : t.hi + 1;
        if (t.hi >= termHist.length) t.hi = -1;
        inp.value = t.hi < 0 ? '' : termHist[t.hi];
        grow();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        inp.setRangeText('    ', inp.selectionStart, inp.selectionEnd, 'end');
      } else if (e.key === 'Escape') {
        e.stopPropagation();
      }
    });
    // 点终端空白处聚焦输入（选中文字时除外）
    el.addEventListener('mouseup', () => { if (!String(getSelection())) inp.focus({ preventScroll: true }); });
    return el;
  }
  async function termRun(t, cmd) {
    if (t.busy) {
      termAppend(t, esc(cmd) + '\n', 'term-stdin');
    } else {
      if (!cmd.trim()) { termAppend(t, esc(termPrompt(t)) + '\n', 'term-echo'); return; }
      if (cmd.trim() === 'cls' || cmd.trim() === 'clear') { t.out.innerHTML = ''; return; }
      termAppend(t, `<span class="tp">${esc(termPrompt(t))}</span> ${esc(cmd)}\n`, 'term-echo');
      if (termHist[termHist.length - 1] !== cmd) { termHist.push(cmd); saveTermHist(); }
      t.ran = true;
      t.busy = true;
    }
    t.hi = -1;
    termSync(t);
    const r = await api('/api/term/run', { id: t.id, cmd }).catch((e) => ({ error: e.message }));
    if (r.error) { termAppend(t, '发送失败：' + r.error + '\n', 'a-r'); t.busy = false; termSync(t); }
  }
  async function termInterrupt(t) {
    termAppend(t, '^C\n', 'term-info');
    await api('/api/term/interrupt', { id: t.id }).catch(() => {});
  }
  async function newTerminal(cwd) {
    const r = await api('/api/term/start', { cwd: cwd || S.cwd || '' }).catch((e) => { toast('无法启动终端：' + e.message, 'err'); return null; });
    if (!r) return null;
    return addTerm({ id: r.id, cwd: r.cwd, busy: true });
  }
  function addTerm(info) {
    const t = Object.assign({ seq: 0, n: (TERMS.reduce((m, x) => Math.max(m, x.n), 0) + 1) }, info);
    TERMS.push(t);
    $('#term-views').appendChild(termView(t));
    termConnect(t);
    selectTerm(t);
    return t;
  }
  function selectTerm(t) {
    activeTerm = t;
    TERMS.forEach((x) => x.el.classList.toggle('hidden', x !== t));
    renderTermTabs();
    termSync(t);
    setTimeout(() => { t.input.focus({ preventScroll: true }); const sc = $('.term-scroll', t.el); sc.scrollTop = sc.scrollHeight; }, 0);
  }
  async function closeTerm(t) {
    if (t.busy && !t.dead && !(await dialogConfirm('关闭终端', '终端里还有命令在运行，关闭会结束它，继续吗？', { danger: true, okLabel: '关闭' }))) return;
    if (t.es) t.es.close();
    api('/api/term/kill', { id: t.id }).catch(() => {});
    t.el.remove();
    TERMS.splice(TERMS.indexOf(t), 1);
    if (activeTerm === t) { activeTerm = TERMS[TERMS.length - 1] || null; if (activeTerm) selectTerm(activeTerm); }
    if (!TERMS.length) toggleTerminal(false);
    renderTermTabs();
  }
  function renderTermTabs() {
    const el = $('#term-tabs');
    el.innerHTML = '';
    const nameOf = (t) => baseName(t.cwd) || 'PowerShell';
    for (const t of TERMS) {
      // 同名的标签加上序号区分
      const dup = TERMS.filter((x) => nameOf(x) === nameOf(t));
      const name = nameOf(t) + (dup.length > 1 ? ' ' + (dup.indexOf(t) + 1) : '');
      const tab = h('div', { class: 'term-tab' + (t === activeTerm ? ' active' : '') + (t.busy ? ' busy' : ''), title: t.cwd },
        `<span class="tt-ico">${t.busy ? '<span class="spin"></span>' : ICON('terminal', 13)}</span><span class="tt-name">${esc(name)}</span><button class="tt-x" title="关闭终端">${ICON('x', 12)}</button>`);
      tab.addEventListener('click', (e) => { if (e.target.closest('.tt-x')) closeTerm(t); else selectTerm(t); });
      tab.addEventListener('auxclick', (e) => { if (e.button === 1) closeTerm(t); });
      el.appendChild(tab);
    }
    $('#term-toggle').classList.toggle('active', !termPanel.classList.contains('hidden'));
    $('#term-toggle').classList.toggle('busy', TERMS.some((t) => t.busy && t.ran));
  }
  async function toggleTerminal(show) {
    const vis = !termPanel.classList.contains('hidden');
    show = show === undefined ? !vis : show;
    if (show && document.body.classList.contains('no-editor')) toggleEditor(true);
    termPanel.classList.toggle('hidden', !show);
    localStorage.setItem('termOpen', show ? '1' : '');
    if (show) {
      if (!TERMS.length) await newTerminal();
      else if (activeTerm) selectTerm(activeTerm);
    }
    renderTermTabs();
  }
  // 把命令放进终端输入框（不直接执行，用户确认后按 Enter）
  async function sendToTerminal(cmd) {
    await toggleTerminal(true);
    const t = activeTerm || (await newTerminal());
    if (!t) return;
    t.input.value = cmd.replace(/\n+$/, '');
    t.input.dispatchEvent(new Event('input'));
    t.input.focus();
    toast('已放到终端，按 Enter 执行', 'ok', 1600);
  }
  $('#term-new').addEventListener('click', () => newTerminal());
  $('#term-int').addEventListener('click', () => activeTerm && termInterrupt(activeTerm));
  $('#term-clear').addEventListener('click', () => { if (activeTerm) { activeTerm.out.innerHTML = ''; activeTerm.input.focus(); } });
  $('#term-hide').addEventListener('click', () => toggleTerminal(false));
  $('#term-toggle').addEventListener('click', () => toggleTerminal());
  // 拖动调整终端高度
  (() => {
    const rs = $('#rs-term');
    const saved = localStorage.getItem('termHeight');
    if (saved) termPanel.style.height = saved;
    rs.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const y0 = e.clientY, h0 = termPanel.getBoundingClientRect().height;
      const maxH = $('#editor').getBoundingClientRect().height - 80;
      document.body.style.cursor = 'row-resize'; document.body.style.userSelect = 'none';
      const move = (ev) => { termPanel.style.height = Math.max(120, Math.min(maxH, h0 - (ev.clientY - y0))) + 'px'; };
      const up = () => { document.body.style.cursor = ''; document.body.style.userSelect = ''; localStorage.setItem('termHeight', termPanel.style.height); removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
      addEventListener('mousemove', move); addEventListener('mouseup', up);
    });
    rs.addEventListener('dblclick', () => { termPanel.style.height = ''; localStorage.removeItem('termHeight'); });
  })();
  // 页面刷新后接回服务器上还开着的终端
  (async () => {
    const r = await api('/api/terms').catch(() => ({ items: [] }));
    for (const it of r.items) addTerm({ id: it.id, cwd: it.cwd, busy: it.busy });
    if (r.items.length && localStorage.getItem('termOpen')) toggleTerminal(true);
    else termPanel.classList.add('hidden');
    renderTermTabs();
  })();

  // ================= 模式 / 模型切换 =================
  async function setMode(mode) {
    if (mode === 'bypassPermissions' && !(await dialogConfirm('全部放行', '“全部放行”会让 AI 不经确认执行任何命令和修改，确定要开启吗？', { danger: true, okLabel: '开启' }))) return;
    S.mode = mode;
    if (S.agent) {
      const r = await api('/api/agent/set-mode', { id: S.agent, mode }).catch((e) => ({ subtype: 'error', error: e.message }));
      if (r.subtype === 'error') toast('切换失败：' + (r.error || ''), 'err');
      else toast('权限模式：' + MODES.find((m) => m[0] === mode)[1], 'ok', 1400);
    }
    updateStatus();
  }
  async function setModel(model) {
    S.model = model;
    S.modelName = null;
    if (S.agent) {
      const r = await api('/api/agent/set-model', { id: S.agent, model }).catch((e) => ({ subtype: 'error', error: e.message }));
      if (r.subtype === 'error') toast('切换模型失败：' + (r.error || ''), 'err');
      else toast('已切换到 ' + ((MODELS.find((m) => m[0] === model) || [, model])[1]), 'ok', 1400);
    }
    updateStatus();
  }
  function modeMenu(anchor) {
    openMenu([{ header: '权限模式' }, ...MODES.map(([v, label, icon, desc]) => ({ icon, label, sub: desc, check: true, checked: v === S.mode, onClick: () => setMode(v) }))], anchor, { above: anchor.closest('.composer-bar') !== null, width: 290 });
  }
  function modelMenu(anchor) {
    const list = MODELS.slice();
    if (S.model && !list.find((m) => m[0] === S.model)) list.push([S.model, S.model, '自定义']);
    openMenu([{ header: '模型' }, ...list.map(([v, label, desc]) => ({ icon: 'cpu', label, sub: desc, check: true, checked: v === S.model, onClick: () => setModel(v) }))], anchor, { above: anchor.closest('.composer-bar') !== null, width: 290 });
  }
  $('#mode-pill').addEventListener('click', (e) => modeMenu(e.currentTarget));
  $('#model-pill').addEventListener('click', (e) => modelMenu(e.currentTarget));
  $('#st-model').classList.add('click');
  $('#st-model').addEventListener('click', (e) => openMenu([{ header: '模型' }, ...MODELS.map(([v, label, desc]) => ({ icon: 'cpu', label, desc, check: true, checked: v === S.model, onClick: () => setModel(v) }))], e.currentTarget, { above: true }));

  // ================= 命令面板 =================
  function commands() {
    const list = [
      { icon: 'plus', title: '新对话', run: () => $('#new-chat').click() },
      { icon: 'folderOpen', title: '打开文件夹…', run: pickFolder },
      { icon: 'search', title: '在文件中搜索', kbd: ['Ctrl', 'Shift', 'F'], run: () => showPanel('search') },
      { icon: 'files', title: '资源管理器', kbd: ['Ctrl', 'Shift', 'E'], run: () => showPanel('files') },
      { icon: 'history', title: '历史会话', kbd: ['Ctrl', 'Shift', 'H'], run: () => showPanel('sessions') },
      { icon: 'terminal', title: '切换终端面板', kbd: ['Ctrl', '`'], run: () => toggleTerminal() },
      { icon: 'terminal', title: '新建终端', run: async () => { await toggleTerminal(true); newTerminal(); } },
      { icon: document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', title: document.documentElement.dataset.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题', run: toggleTheme },
      { icon: 'columns', title: '显示/隐藏编辑器', kbd: ['Ctrl', 'B'], run: () => toggleEditor() },
      { icon: 'layout', title: '显示/隐藏侧边栏', run: () => toggleSidebar() },
      { icon: 'settings', title: '设置', kbd: ['Ctrl', ','], run: openSettings },
      { icon: 'keyboard', title: '快捷键', run: openShortcuts },
      { icon: 'sparkles', title: '压缩上下文 (/compact)', sub: '让 Claude 总结之前的对话以节省上下文', run: () => runSlash('/compact') },
      { icon: 'fileText', title: '导出对话为 Markdown', run: exportChat },
      { icon: 'copy', title: '复制命令行恢复命令', sub: '在终端里继续这个会话', run: copyResume },
      { icon: 'refresh', title: '刷新文件树', run: () => { loadTree(); loadGit(); } },
    ];
    if (S.busy) list.unshift({ icon: 'stop', title: '中断当前任务', kbd: ['Esc'], run: interrupt });
    if (S.active) list.push({ icon: 'check', title: '保存当前文件', kbd: ['Ctrl', 'S'], run: saveActive });
    for (const [v, label, icon, desc] of MODES) list.push({ icon, title: '权限模式：' + label, sub: desc, run: () => setMode(v) });
    for (const [v, label, desc] of MODELS) list.push({ icon: 'cpu', title: '切换模型：' + label, sub: desc, run: () => setModel(v) });
    return list;
  }
  const pal = { items: [], sel: 0, seq: 0 };
  function openPalette(initial = '') {
    hideMenus();
    $('#palette').classList.remove('hidden');
    const inp = $('#pal-input');
    inp.value = initial;
    renderPalette();
    setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
  }
  function closePalette() { $('#palette').classList.add('hidden'); }
  function matchScore(text, q) {
    if (!q) return 1;
    const t = text.toLowerCase();
    const i = t.indexOf(q);
    if (i >= 0) return 100 - i;
    let ti = 0;
    for (const c of q) { ti = t.indexOf(c, ti); if (ti < 0) return 0; ti++; }
    return 10;
  }
  function markText(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }
  async function renderPalette() {
    const raw = $('#pal-input').value;
    const cmdOnly = raw.startsWith('>');
    const q = (cmdOnly ? raw.slice(1) : raw).trim().toLowerCase();
    const seq = ++pal.seq;
    const sections = [];
    const cmds = commands().map((c) => ({ ...c, score: matchScore(c.title + ' ' + (c.sub || ''), q) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
    if (cmdOnly) sections.push(['命令', cmds]);
    else {
      if (!q) {
        const recentFiles = S.tabs.slice().reverse().slice(0, 5).map((t) => ({ badge: FILE_BADGE(baseName(t.path)), title: baseName(t.path), sub: relPath(dirName(t.path)), run: () => openFile(t.path) }));
        if (recentFiles.length) sections.push(['已打开的文件', recentFiles]);
        sections.push(['命令', cmds.slice(0, 8)]);
        const ss = S.sessions.slice(0, 4).map((s) => ({ icon: 'message', title: s.title, sub: relTime(s.mtime), run: () => openSession(s) }));
        if (ss.length) sections.push(['最近会话', ss]);
      } else {
        sections.push(['文件', null]);
        if (cmds.length) sections.push(['命令', cmds.slice(0, 6)]);
        const ss = S.sessions.filter((s) => s.title.toLowerCase().includes(q)).slice(0, 5).map((s) => ({ icon: 'message', title: s.title, sub: relTime(s.mtime), run: () => openSession(s) }));
        if (ss.length) sections.push(['会话', ss]);
      }
    }
    const draw = (fileItems) => {
      if (seq !== pal.seq) return;
      const list = $('#pal-list');
      list.innerHTML = '';
      pal.items = [];
      for (const [title, items0] of sections) {
        const items = items0 || fileItems || [];
        if (!items.length) continue;
        list.appendChild(h('div', { class: 'pal-sec' }, esc(title)));
        for (const it of items) {
          const idx = pal.items.length;
          const row = h('div', { class: 'pal-item' + (idx === pal.sel ? ' sel' : '') },
            `<span class="pi-ico">${it.badge || ICON(it.icon || 'file', 15)}</span><span class="pi-main"><span class="pi-title">${markText(it.title, q)}</span>${it.sub ? `<span class="pi-sub">${esc(it.sub)}</span>` : ''}</span>${it.kbd ? `<span class="pi-kbd">${it.kbd.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>` : ''}`);
          row.addEventListener('mousemove', () => { if (pal.sel !== idx) { pal.sel = idx; $$('.pal-item').forEach((x, k) => x.classList.toggle('sel', k === idx)); } });
          row.addEventListener('click', () => runPal(idx));
          list.appendChild(row);
          pal.items.push(it);
        }
      }
      if (!pal.items.length) list.innerHTML = `<div class="pal-empty">${fileItems === undefined && sections.some((s) => s[1] === null) ? '搜索中…' : '没有找到匹配项'}</div>`;
      if (pal.sel >= pal.items.length) pal.sel = Math.max(0, pal.items.length - 1);
    };
    pal.sel = 0;
    draw(undefined);
    if (sections.some((s) => s[1] === null)) {
      if (!S.cwd) return draw([]);
      const r = await api(`/api/search-files?root=${encodeURIComponent(S.cwd)}&q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
      draw(r.items.slice(0, 10).map((f) => ({ badge: FILE_BADGE(f.name), title: f.name, sub: relPath(dirName(f.path)), run: () => openFile(f.path) })));
    }
  }
  function runPal(i) {
    const it = pal.items[i];
    if (!it) return;
    closePalette();
    it.run();
  }
  let palT;
  $('#pal-input').addEventListener('input', () => { clearTimeout(palT); palT = setTimeout(renderPalette, 70); });
  $('#pal-input').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!pal.items.length) return;
      pal.sel = (pal.sel + (e.key === 'ArrowDown' ? 1 : -1) + pal.items.length) % pal.items.length;
      $$('.pal-item').forEach((x, k) => x.classList.toggle('sel', k === pal.sel));
      $$('.pal-item')[pal.sel].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); runPal(pal.sel); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); }
  });
  $('#palette').addEventListener('mousedown', (e) => { if (e.target.id === 'palette') closePalette(); });

  async function runSlash(cmd) {
    if (S.busy) { toast('请等待当前任务完成', 'err'); return; }
    await doSend(cmd, []);
  }
  function copyResume() {
    if (!S.sessionId) { toast('当前还没有会话', 'err'); return; }
    const exe = S.cfg.exe || 'claude';
    copyText(`cd /d "${S.cwd}" && "${exe}" --resume ${S.sessionId}`, '已复制恢复命令，可粘贴到终端运行');
  }
  function exportChat() {
    if (!S.log.length) { toast('当前对话是空的', 'err'); return; }
    let md = `# ${S.title}\n\n> 工作区：${S.cwd}  \n> 导出时间：${new Date().toLocaleString()}\n\n`;
    for (const e of S.log) {
      if (e.role === 'user') md += `## 🧑 用户\n\n${e.text}\n\n`;
      else if (e.role === 'assistant') md += `## 🤖 Claude\n\n${e.text}\n\n`;
      else md += `> 🔧 ${e.text}\n\n`;
    }
    const a = h('a', { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: `${S.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || 'chat'}.md` });
    document.body.appendChild(a); a.click(); a.remove();
    toast('已导出', 'ok');
  }

  // ================= 设置 / 快捷键 =================
  function openSettings() {
    const body = h('div');
    const modelOpts = MODELS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('') + (S.cfg.model && !MODELS.find((m) => m[0] === S.cfg.model) ? `<option value="${esc(S.cfg.model)}">${esc(S.cfg.model)}</option>` : '');
    body.innerHTML = `
      <div class="set-sec"><h4>外观</h4><div class="set-card">
        <div class="set-row"><div class="sl"><b>主题</b><small>界面配色方案</small></div>
          <div class="seg" id="s-theme"><button data-v="dark">${ICON('moon', 13)}深色</button><button data-v="light">${ICON('sun', 13)}浅色</button><button data-v="system">跟随系统</button></div></div>
        <div class="set-row"><div class="sl"><b>字号</b><small>界面与对话的文字大小</small></div>
          <div class="range"><input type="range" id="s-font" min="12" max="16" step="0.5"><output id="s-font-v"></output></div></div>
      </div></div>
      <div class="set-sec"><h4>对话</h4><div class="set-card">
        <div class="set-row"><div class="sl"><b>完成时桌面通知</b><small>窗口不在前台时，任务完成或需要确认会弹出通知</small></div><label class="switch"><input type="checkbox" id="s-notify"><span></span></label></div>
        <div class="set-row"><div class="sl"><b>自动展开思考过程</b><small>默认折叠，点击可查看</small></div><label class="switch"><input type="checkbox" id="s-think"><span></span></label></div>
      </div></div>
      <div class="set-sec"><h4>Claude Code</h4><div class="set-card">
        <div class="set-row stack"><div class="sl"><b>可执行文件</b><small>qlaude.exe 的位置（也可以用官方的 claude）</small></div><div class="exe-pick"><input class="text" id="s-exe" spellcheck="false"><button class="btn sm" id="s-exe-browse" type="button">浏览…</button><button class="btn sm" id="s-exe-find" type="button" title="在常见位置自动查找 qlaude.exe">自动查找</button></div></div>
        <div class="set-row"><div class="sl"><b>默认模型</b><small>新对话使用的模型</small></div><select id="s-model">${modelOpts}</select></div>
        <div class="set-row"><div class="sl"><b>默认权限模式</b><small>新对话的权限模式</small></div><select id="s-mode">${MODES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
        <div class="set-row"><div class="sl"><b>思考强度</b><small>effort，越高越仔细但更慢</small></div><select id="s-effort"><option value="">默认</option><option value="low">low</option><option value="medium">medium</option><option value="high">high</option><option value="xhigh">xhigh</option><option value="max">max</option></select></div>
      </div><p style="font-size:11.5px;color:var(--text3);margin:8px 2px 0">可执行文件和思考强度的修改从下一个新对话开始生效。</p></div>`;
    const orig = { theme: P.theme, fontSize: P.fontSize };
    openModal({
      title: '设置', body,
      buttons: [{ label: '取消', value: null }, { label: '保存', primary: true, value: 'save' }],
      onOpen: (box) => {
        const seg = $('#s-theme', box);
        const syncSeg = () => $$('button', seg).forEach((b) => b.classList.toggle('on', b.dataset.v === P.theme));
        syncSeg();
        seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; P.theme = b.dataset.v; applyTheme(); syncSeg(); });
        const fs = $('#s-font', box), fv = $('#s-font-v', box);
        fs.value = P.fontSize; fv.textContent = P.fontSize + 'px';
        fs.addEventListener('input', () => { P.fontSize = +fs.value; fv.textContent = fs.value + 'px'; applyFont(); });
        $('#s-notify', box).checked = P.notify;
        $('#s-think', box).checked = P.expandThinking;
        $('#s-exe', box).value = S.cfg.exe || '';
        $('#s-exe-browse', box).addEventListener('click', async () => { const r = await api('/api/pick-exe').catch(() => ({})); if (r.path) $('#s-exe', box).value = r.path; });
        $('#s-exe-find', box).addEventListener('click', async () => { const r = await api('/api/find-exe').catch(() => ({})); if (r.path) { $('#s-exe', box).value = r.path; toast('找到了：' + r.path, 'ok'); } else toast('没有找到 qlaude.exe，请点“浏览…”手动选择', 'err'); });
        $('#s-model', box).value = S.cfg.model || '';
        $('#s-mode', box).value = S.cfg.permissionMode || 'acceptEdits';
        $('#s-effort', box).value = S.cfg.effort || '';
      },
    }).then(async (v) => {
      const box = $('#modal-box');
      if (v !== 'save') { P.theme = orig.theme; P.fontSize = orig.fontSize; applyTheme(); applyFont(); return; }
      P.notify = $('#s-notify', box).checked;
      P.expandThinking = $('#s-think', box).checked;
      savePrefs();
      if (P.notify && window.Notification && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      try {
        const r = await api('/api/config', { exe: $('#s-exe', box).value.trim(), model: $('#s-model', box).value, permissionMode: $('#s-mode', box).value, effort: $('#s-effort', box).value });
        S.cfg = { ...S.cfg, ...r };
        if (!S.agent) { S.model = S.cfg.model; S.mode = S.cfg.permissionMode; updateStatus(); }
        toast('设置已保存', 'ok');
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    });
  }
  // 找不到 qlaude.exe 时提示设置（安装给别人用时最常见的问题）
  function checkExe() {
    if (S.cfg.exeOk !== false) return;
    const el = h('div', { class: 'exe-banner' }, `${ICON('alert', 16)}<span>没有找到 Claude 程序（<code>${esc(S.cfg.exe || 'qlaude.exe')}</code>），请先指定 qlaude.exe 的位置。</span><button class="btn sm primary">选择 qlaude.exe</button><button class="btn sm">打开设置</button>`);
    const [pick, set] = $$('button', el);
    pick.addEventListener('click', async () => {
      const r = await api('/api/pick-exe').catch(() => ({}));
      if (!r.path) return;
      S.cfg = { ...S.cfg, ...(await api('/api/config', { exe: r.path })) , exeOk: true };
      el.remove(); toast('已设置：' + r.path, 'ok');
    });
    set.addEventListener('click', () => { el.remove(); openSettings(); });
    $('.composer-wrap').prepend(el);
  }
  function openShortcuts() {
    const rows = [
      ['发送消息', 'Enter'], ['换行', 'Shift+Enter'], ['中断 AI', 'Esc'], ['恢复上一条消息', '↑（输入框为空时）'],
      ['命令面板', 'Ctrl+K'], ['快速打开文件', 'Ctrl+P'], ['在文件中搜索', 'Ctrl+Shift+F'], ['资源管理器', 'Ctrl+Shift+E'], ['历史会话', 'Ctrl+Shift+H'],
      ['显示/隐藏编辑器', 'Ctrl+B'], ['显示/隐藏终端', 'Ctrl+`'], ['聚焦输入框', 'Ctrl+L'], ['保存文件', 'Ctrl+S'], ['设置', 'Ctrl+,'],
      ['终端：中断', 'Ctrl+C'], ['终端：清屏', 'Ctrl+L'], ['放大字号', 'Ctrl+='], ['缩小字号', 'Ctrl+-'], ['恢复默认字号', 'Ctrl+0'],
      ['引用文件', '@ 或右键文件 / 拖入输入框'], ['斜杠命令', '/'], ['粘贴图片 / 文件', 'Ctrl+V 或拖入窗口'],
    ];
    const kb = (s) => s.split(/(?<!^)\+(?!$)/).map((k) => (/^[A-Za-z]+$|^[↑,/@`=0-]$|^Enter$|^Esc$/.test(k) ? `<kbd>${esc(k)}</kbd>` : `<span style="color:var(--text3);font-size:12px">${esc(k)}</span>`)).join(' ');
    openModal({ title: '快捷键', body: `<div class="kb-list">${rows.map(([a, b]) => `<div>${esc(a)}</div><div>${kb(b)}</div>`).join('')}</div>`, buttons: [{ label: '知道了', primary: true, value: true }] });
  }

  // ================= 事件绑定 =================
  $('#send-btn').addEventListener('click', () => {
    if (S.busy && !($('#input').value.trim() || S.images.length)) interrupt(); else sendMessage();
  });
  $('#new-chat').addEventListener('click', async () => {
    await leaveChat(); newChat(); ta.focus(); renderBgPill(); updateSessionBadges();
  });
  $('#chat-more').addEventListener('click', (e) => openMenu([
    { icon: 'sparkles', label: '压缩上下文', desc: '/compact', onClick: () => runSlash('/compact') },
    { icon: 'fileText', label: '导出为 Markdown', onClick: exportChat },
    { icon: 'edit', label: '重命名会话', onClick: () => renameSession() },
    'sep',
    { icon: 'terminal', label: '复制命令行恢复命令', onClick: copyResume },
    { icon: 'copy', label: '复制会话 ID', onClick: () => (S.sessionId ? copyText(S.sessionId) : toast('当前还没有会话', 'err')) },
    'sep',
    { icon: 'history', label: '历史会话', onClick: () => showPanel('sessions') },
  ], e.currentTarget, { alignRight: true }));
  $('#chat-title').addEventListener('dblclick', () => renameSession());
  $('#ws-btn').addEventListener('click', (e) => { e.stopPropagation(); if (menuOwner === $('#ws-btn')) hideMenus(); else showWsMenu(); });
  $('#w-open').addEventListener('click', pickFolder);
  $('#w-palette').addEventListener('click', () => openPalette());
  $('#palette-btn').addEventListener('click', () => openPalette());
  $('#theme-btn').addEventListener('click', toggleTheme);
  $('#toggle-editor').addEventListener('click', () => toggleEditor());
  $('#toggle-sidebar').addEventListener('click', () => toggleSidebar());
  $('#refresh-tree').addEventListener('click', () => { loadTree(); loadGit(); });
  $('#collapse-tree').addEventListener('click', () => { expanded.clear(); loadTree(); });
  $('#new-file').addEventListener('click', () => S.cwd ? newEntry(S.cwd, false) : pickFolder());
  $('#new-folder').addEventListener('click', () => S.cwd ? newEntry(S.cwd, true) : pickFolder());
  $('#refresh-sessions').addEventListener('click', loadSessions);
  $('#settings-btn').addEventListener('click', openSettings);
  $('#shortcuts-btn').addEventListener('click', openShortcuts);
  $('#git-chip').addEventListener('click', loadGit);
  $$('.act[data-panel]').forEach((b) => b.addEventListener('click', () => {
    const name = b.dataset.panel;
    if (b.classList.contains('active') && !document.body.classList.contains('no-sidebar')) { toggleSidebar(false); return; }
    showPanel(name);
  }));
  $$('.sg').forEach((c) => c.addEventListener('click', () => { ta.value = c.dataset.prompt; autoGrow(); sendMessage(); }));
  // 消息区里的点击：复制代码、打开文件路径
  msgs().addEventListener('click', (e) => {
    const rt = e.target.closest('.to-term');
    if (rt) { sendToTerminal(rt.closest('.codeblock').querySelector('code').innerText); return; }
    const cp = e.target.closest('.copy');
    if (cp) {
      const code = cp.closest('.codeblock').querySelector('code').innerText;
      navigator.clipboard.writeText(code).catch(() => {});
      cp.classList.add('done');
      const span = $('span', cp); if (span) span.textContent = '已复制';
      setTimeout(() => { cp.classList.remove('done'); if (span) span.textContent = '复制'; }, 1400);
      return;
    }
    const p = e.target.closest('code.path, .kv-v.fp');
    if (p) openFile(p.dataset.path);
  });
  const quoteBtn = h('button', { class: 'quote-pill hidden' }, ICON('message', 13) + '引用');
  document.body.appendChild(quoteBtn);
  let quoteText = '';
  const hideQuote = () => quoteBtn.classList.add('hidden');
  msgs().addEventListener('mouseup', () => setTimeout(() => {
    const sel = getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    if (!text) return hideQuote();
    const blk = (n) => n && (n.nodeType === 1 ? n : n.parentElement)?.closest('.msg-ai, .msg-user .bubble, .thinking .body, .tool-body');
    const a = blk(sel.anchorNode), b = blk(sel.focusNode);
    if (!a || a !== b || a.classList.contains('streaming')) return hideQuote();
    quoteText = text;
    const rc = sel.getRangeAt(0).getBoundingClientRect();
    quoteBtn.classList.remove('hidden');
    const w = quoteBtn.offsetWidth;
    quoteBtn.style.left = Math.max(8, Math.min(innerWidth - w - 8, rc.left + rc.width / 2 - w / 2)) + 'px';
    quoteBtn.style.top = Math.max(8, rc.top - 38) + 'px';
  }, 0));
  quoteBtn.addEventListener('mousedown', (e) => e.preventDefault());
  quoteBtn.addEventListener('click', () => {
    const q = quoteText.split('\n').map((l) => '> ' + l).join('\n') + '\n\n';
    const pre = ta.value && !ta.value.endsWith('\n') ? ta.value + '\n\n' : ta.value;
    ta.value = pre + q;
    hideQuote(); getSelection().removeAllRanges();
    autoGrow(); updateSendBtn(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  });
  msgs().addEventListener('scroll', hideQuote, { passive: true });
  document.addEventListener('mousedown', (e) => { if (e.target !== quoteBtn && !quoteBtn.contains(e.target)) hideQuote(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideQuote(); });
  $('#editor-body').addEventListener('click', (e) => {
    const cp = e.target.closest('.copy');
    if (cp) { navigator.clipboard.writeText(cp.closest('.codeblock').querySelector('code').innerText).catch(() => {}); toast('已复制代码', 'ok', 1200); return; }
    const p = e.target.closest('code.path');
    if (p && S.active) openFile(/^[A-Za-z]:/.test(p.dataset.path) ? p.dataset.path : dirName(S.active.path) + '\\' + p.dataset.path.replace(/\//g, '\\'));
  });
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (!$('#modal').classList.contains('hidden')) { closeModal(null); return; }
      if (!$('#palette').classList.contains('hidden')) { closePalette(); return; }
      if (!$('#ctx-menu').classList.contains('hidden')) { hideMenus(); return; }
      if ($('.lightbox')) { $('.lightbox').remove(); return; }
      const tgt = e.target;
      const inField = tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT') && tgt.id !== 'input';
      if (S.busy && !popup.kind && !inField) interrupt();
      return;
    }
    if (!mod) return;
    if (e.key === '`' || e.code === 'Backquote') { e.preventDefault(); toggleTerminal(); return; }
    if (k === 'k' || (k === 'p' && !e.shiftKey)) { e.preventDefault(); openPalette(); }
    else if (k === 'p' && e.shiftKey) { e.preventDefault(); openPalette('>'); }
    else if (k === 's') { e.preventDefault(); saveActive(); }
    else if (k === 'b' && !e.shiftKey) { e.preventDefault(); toggleEditor(); }
    else if (k === 'l') { e.preventDefault(); ta.focus(); }
    else if (k === ',') { e.preventDefault(); openSettings(); }
    else if (e.shiftKey && k === 'f') { e.preventDefault(); showPanel('search'); }
    else if (e.shiftKey && k === 'e') { e.preventDefault(); showPanel('files'); }
    else if (e.shiftKey && k === 'h') { e.preventDefault(); showPanel('sessions'); }
    else if (['=', '+', '-', '_', '0'].includes(k)) {
      e.preventDefault();
      if (e.repeat) return;
      P.fontSize = k === '0' ? 13.5 : Math.max(11, Math.min(18, P.fontSize + (k === '-' || k === '_' ? -0.5 : 0.5)));
      applyFont(); savePrefs();
      toast('字号 ' + P.fontSize + 'px', 'info', 900);
    }
  });
  window.addEventListener('beforeunload', (e) => { if (S.tabs.some((t) => t.dirty)) { e.preventDefault(); e.returnValue = ''; } });
  // 记住上一条发送的文本（输入框为空时按 ↑ 恢复）
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && ta.value.trim() && ($('#popup').classList.contains('hidden'))) S.lastSent = ta.value.trim();
  }, true);

  // 拖动调整宽度（双击恢复默认）
  function dragResize(handle, target, key, sign, def) {
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX, startW = target.getBoundingClientRect().width;
      handle.classList.add('drag');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      const move = (ev) => { target.style.width = Math.max(180, Math.min(innerWidth * 0.7, startW + sign * (ev.clientX - startX))) + 'px'; };
      const up = () => {
        handle.classList.remove('drag'); document.body.style.cursor = ''; document.body.style.userSelect = '';
        localStorage.setItem(key, target.style.width);
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    });
    handle.addEventListener('dblclick', () => { target.style.width = def; localStorage.removeItem(key); });
  }
  dragResize($('#rs-side'), $('#sidebar'), 'sideWidth', 1, '264px');
  dragResize($('#rs-chat'), $('#chat'), 'chatWidth', -1, '500px');

  // 心跳：窗口关闭后服务端可自动退出
  setInterval(() => fetch('/api/ping').catch(() => {}), 10000);
  fetch('/api/ping').catch(() => {});
  if (P.notify && window.Notification && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  // 窗口重新获得焦点时刷新 Git 状态
  window.addEventListener('focus', () => { if (S.cwd && !S.busy) loadGit(); });

  init().catch((e) => toast('初始化失败：' + e.message, 'err', 6000));
})();
