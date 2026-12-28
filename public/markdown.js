// 轻量 Markdown 渲染器（无依赖）：标题、段落、列表（含任务列表）、代码块、行内代码、粗斜体、链接、表格、引用、分割线
(function () {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------------- 语法高亮：单遍分词器 ----------------
  const KW_WORDS = 'const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|delete|class|extends|super|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|def|lambda|pass|elif|and|or|not|is|None|True|False|null|undefined|true|false|this|self|public|private|protected|static|readonly|void|int|long|float|double|char|string|bool|boolean|struct|enum|interface|type|fn|impl|pub|use|mod|match|package|func|go|defer|select|with|as|yield|raise|except|global|nonlocal|echo|then|fi|done|esac|elseif|end|local|require|module|namespace|using|virtual|override|abstract|final|auto|unsigned|signed|mut|ref|where|loop|crate|trait|dyn|goto|sizeof|extern';
  const LANG_ALIAS = { javascript: 'js', typescript: 'ts', python: 'py', shell: 'sh', bash: 'sh', zsh: 'sh', powershell: 'ps1', pwsh: 'ps1', htm: 'html', xml: 'html', svg: 'html', vue: 'html', yml: 'yaml', golang: 'go', rust: 'rs', 'c++': 'cpp', cmd: 'bat', scss: 'css', less: 'css', jsonc: 'json', markdown: 'md' };
  const src = (re) => re.source;
  const STR_D = src(/"(?:\\.|[^"\\\n])*"/), STR_S = src(/'(?:\\.|[^'\\\n])*'/), STR_B = src(/`(?:\\.|[^`\\])*`/);
  const C_LINE = src(/\/\/[^\n]*/), C_BLOCK = src(/\/\*[\s\S]*?\*\//);
  const TAIL = [
    ['k', '\\b(?:' + KW_WORDS + ')\\b'],
    ['f', src(/[A-Za-z_$][\w$]*(?=\s*\()/)],
    ['n', src(/\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/)],
    ['', src(/[A-Za-z_$][\w$]*/)],
  ];
  const RULES = {
    c: [['c', C_LINE], ['c', C_BLOCK], ['s', STR_D], ['s', STR_S], ['s', STR_B], ['f', src(/@[A-Za-z_][\w.]*/)], ...TAIL],
    hash: [['s', src(/"""[\s\S]*?"""/)], ['s', src(/'''[\s\S]*?'''/)], ['c', src(/#[^\n]*/)], ['s', STR_D], ['s', STR_S], ['f', src(/@[A-Za-z_][\w.]*/)], ['p', src(/\$\{?[\w]+\}?/)], ...TAIL],
    sql: [['c', src(/--[^\n]*/)], ['c', C_BLOCK], ['s', STR_D], ['s', STR_S],
      ['k', src(/\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|DROP|ALTER|JOIN|LEFT|RIGHT|INNER|OUTER|ON|GROUP|BY|ORDER|HAVING|LIMIT|AS|AND|OR|NOT|NULL|PRIMARY|KEY|INDEX|DISTINCT|UNION|select|from|where|insert|into|values|update|set|delete|create|table|drop|alter|join|left|right|inner|outer|on|group|by|order|having|limit|as|and|or|not|null|primary|key|index|distinct|union)\b/)], ...TAIL],
    bat: [['c', src(/^\s*(?:[Rr][Ee][Mm]\s|::)[^\n]*/)], ['s', src(/"[^"\n]*"/)], ['p', src(/%[\w~:]+%?|![\w]+!/)],
      ['k', src(/\b(?:echo|set|if|else|goto|call|exit|for|in|do|not|exist|start|cd|where|pause|setlocal|endlocal|ECHO|SET|IF|ELSE|GOTO|CALL|EXIT|FOR|IN|DO|NOT|EXIST|START)\b/)], ['n', src(/\b\d+\b/)], ['', src(/[A-Za-z_]\w*/)]],
    json: [['p', STR_D + src(/(?=\s*:)/)], ['s', STR_D], ['k', src(/\b(?:true|false|null)\b/)], ['n', src(/-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/)], ['c', C_LINE]],
    html: [['c', src(/<!--[\s\S]*?-->/)], ['t', src(/<\/?[A-Za-z][\w:-]*/)], ['t', src(/\/?>/)], ['p', src(/[\w:@.-]+(?==)/)], ['s', src(/"[^"\n]*"/)], ['s', src(/'[^'\n]*'/)]],
    css: [['c', C_BLOCK], ['s', STR_D], ['s', STR_S], ['n', src(/#[0-9a-fA-F]{3,8}\b/)], ['p', src(/[\w-]+(?=\s*:[^:{;\n]*[;}\n])/)],
      ['n', src(/-?\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?/)], ['k', src(/@[\w-]+|!important/)], ['f', src(/[\w-]+(?=\()/)], ['t', src(/[.#]?[A-Za-z][\w-]*/)]],
    md: [['k', src(/^#{1,6}\s[^\n]*/)], ['s', src(/`[^`\n]+`/)], ['f', src(/\*\*[^*\n]+\*\*/)], ['p', src(/\[[^\]\n]+\]\([^)\n]+\)/)], ['c', src(/^\s*>[^\n]*/)]],
  };
  const COMPILED = {};
  function compile(kind) {
    if (!COMPILED[kind]) {
      const rules = RULES[kind];
      COMPILED[kind] = { re: new RegExp(rules.map((r) => '(' + r[1] + ')').join('|'), 'gm'), rules };
    }
    return COMPILED[kind];
  }
  function kindOf(lang) {
    if (/^(py|sh|ps1|yaml|toml|rb|ruby|r|dockerfile|makefile|conf|ini|env|gitignore|perl|pl|properties)$/.test(lang)) return 'hash';
    if (/^(sql|lua)$/.test(lang)) return 'sql';
    if (RULES[lang] && lang !== 'c') return lang;
    if (/^(txt|text|plain|log|csv|plaintext|output|console)?$/.test(lang)) return null;
    return 'c';
  }
  function highlight(code, lang) {
    code = String(code);
    if (code.length > 300000) return esc(code);
    lang = (lang || '').toLowerCase();
    lang = LANG_ALIAS[lang] || lang;
    if (lang === 'diff' || lang === 'patch') {
      return code.split('\n').map((l) => (/^\+/.test(l) ? `<span class="tok-add">${esc(l)}</span>` : /^-/.test(l) ? `<span class="tok-del">${esc(l)}</span>` : /^@@/.test(l) ? `<span class="tok-k">${esc(l)}</span>` : esc(l))).join('\n');
    }
    const kind = kindOf(lang);
    if (!kind) return esc(code);
    const { re, rules } = compile(kind);
    re.lastIndex = 0;
    let out = '', last = 0, m;
    while ((m = re.exec(code))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      let g = 1;
      while (m[g] === undefined) g++;
      const cls = rules[g - 1][0];
      if (m.index > last) out += esc(code.slice(last, m.index));
      out += cls ? `<span class="tok-${cls}">${esc(m[0])}</span>` : esc(m[0]);
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  // ---------------- 行内元素 ----------------
  function inline(s) {
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0001${String.fromCharCode(0xE000 + codes.length - 1)}\u0001`; });
    s = esc(s);
    // 链接、图片、自动链接先整体换成占位符，避免后面的粗体/斜体规则改写 URL 或产生嵌套 <a>
    const raws = [];
    const keep = (html) => { raws.push(html); return `\u0002${String.fromCharCode(0xE000 + raws.length - 1)}\u0002`; };
    const emph = (t) => t
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__([^_]+)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => (/^(https?:|data:image)/.test(url) ? keep(`<img alt="${alt}" src="${url}">`) : alt));
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => {
      if (/^https?:/i.test(href)) return keep(`<a href="${href}" target="_blank" rel="noopener">${emph(t)}</a>`);
      return keep(`<code class="path" data-path="${href}">${t}</code>`);
    });
    s = s.replace(/(^|[\s(（])(https?:\/\/[^\s<)）\u0001\u0002]+)/g, (_, pre, url) => pre + keep(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`));
    s = emph(s);
    s = s.replace(/\u0002([-])\u0002/g, (_, ch) => raws[ch.charCodeAt(0) - 0xE000]);
    s = s.replace(/\u0001([-])\u0001/g, (_, ch) => {
      const c = codes[ch.charCodeAt(0) - 0xE000];
      const looksPath = /^[\w.\-\\/:]+\.[\w]{1,8}(:\d+)?$/.test(c) || /^[A-Za-z]:[\\/]/.test(c);
      return looksPath ? `<code class="path" data-path="${esc(c)}">${esc(c)}</code>` : `<code>${esc(c)}</code>`;
    });
    return s;
  }

  const COPY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/></svg>';
  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

  // ---------------- 块级元素 ----------------
  function render(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let html = '';
    let i = 0;
    const isTableSep = (l) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes('-') && (l.includes('|') || /-{3,}/.test(l));
    const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const aligns = (l) => cells(l).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
    const isHr = (l) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);
    const startsBlock = (l, next) => /^(\s*(```|~~~)|#{1,6}\s|\s*>)/.test(l) || LIST_RE.test(l) || isHr(l) || (l.includes('|') && next !== undefined && isTableSep(next));

    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
      if (fence) {
        const mark = fence[1];
        const lang = fence[2] || '';
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(mark)) buf.push(lines[i++]);
        const closed = i < lines.length;
        i++;
        html += `<div class="codeblock${closed ? '' : ' open'}"><div class="cb-head"><span class="lang">${esc(lang || 'text')}</span>${/^(powershell|ps1?|pwsh|cmd|bat|shell|sh|bash|console|terminal)$/i.test(lang || '') ? '<button class="to-term" title="放到终端里（按 Enter 执行）"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5M12 19h8"/></svg><span>终端</span></button>' : ''}<button class="copy" title="复制代码">${COPY_SVG}<span>复制</span></button></div><pre><code>${highlight(buf.join('\n'), lang)}</code></pre></div>`;
        continue;
      }
      if (!line.trim()) { i++; continue; }
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) { const n = Math.min(h[1].length, 4); html += `<h${n}>${inline(h[2].replace(/\s#+\s*$/, ''))}</h${n}>`; i++; continue; }
      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(line);
        const al = aligns(lines[i + 1]);
        const st = (k) => (al[k] ? ` style="text-align:${al[k]}"` : '');
        i += 2;
        let t = '<div class="table-wrap"><table><thead><tr>' + head.map((c, k) => `<th${st(k)}>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          t += '<tr>' + cells(lines[i]).map((c, k) => `<td${st(k)}>${inline(c)}</td>`).join('') + '</tr>';
          i++;
        }
        html += t + '</tbody></table></div>';
        continue;
      }
      if (isHr(line)) { html += '<hr>'; i++; continue; }
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
        html += `<blockquote>${render(buf.join('\n'))}</blockquote>`;
        continue;
      }
      const li = line.match(LIST_RE);
      if (li) {
        const ordered = /\d/.test(li[2]);
        const baseIndent = li[1].length;
        const sameType = (marker) => /\d/.test(marker) === ordered;
        const start = ordered ? parseInt(li[2], 10) : 1;
        const items = [];
        while (i < lines.length) {
          const l = lines[i];
          if (!l.trim()) {
            // 空行：如果之后仍是同级同类列表项或缩进内容，则继续
            let j = i;
            while (j < lines.length && !lines[j].trim()) j++;
            const nx = lines[j];
            if (nx === undefined) break;
            const mn = nx.match(LIST_RE);
            const ind = nx.match(/^(\s*)/)[1].length;
            if ((mn && mn[1].length === baseIndent && sameType(mn[2])) || (items.length && ind > baseIndent)) {
              if (items.length) items[items.length - 1].push('');
              i = j;
              continue;
            }
            break;
          }
          const m = l.match(LIST_RE);
          const ind = l.match(/^(\s*)/)[1].length;
          if (m && m[1].length === baseIndent) {
            if (!sameType(m[2])) break;
            items.push([m[3]]);
            i++;
            continue;
          }
          if (ind > baseIndent && items.length) {
            items[items.length - 1].push(l.slice(Math.min(ind, baseIndent + (ordered ? 3 : 2))));
            i++;
            continue;
          }
          if (!m && items.length && !startsBlock(l, lines[i + 1])) { // 惰性续行
            items[items.length - 1].push(l.trim());
            i++;
            continue;
          }
          break;
        }
        let out = ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>` : '<ul>';
        for (const it of items) {
          let first = it[0];
          const rest = it.slice(1);
          const task = first.match(/^\[([ xX])\]\s+(.*)$/);
          if (task) first = task[2];
          // 续行（非块级）合并到首行
          while (rest.length && rest[0].trim() && !startsBlock(rest[0], rest[1])) first += ' ' + rest.shift().trim();
          const body = inline(first) + (rest.some((x) => x.trim()) ? render(rest.join('\n')) : '');
          out += task ? `<li class="task${task[1] !== ' ' ? ' done' : ''}"><span class="cbx"></span><span>${body}</span></li>` : `<li>${body}</li>`;
        }
        html += out + (ordered ? '</ol>' : '</ul>');
        continue;
      }
      const buf = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) buf.push(lines[i++]);
      html += `<p>${buf.map(inline).join('<br>')}</p>`;
    }
    return html;
  }

  window.MD = { render, esc, highlight };
})();
