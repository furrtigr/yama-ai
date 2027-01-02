/* Yama Markdown: безопасное оформление ответов.
   Строит DOM через createElement/textContent, HTML из ответа модели не исполняется. */
(function(){
  "use strict";
  function el(tag, cls, text){
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- простые формулы: LaTeX → читаемый текст ---------- */
  var TEX = { times:"×", cdot:"·", div:"÷", pm:"±", le:"≤", leq:"≤", ge:"≥", geq:"≥", ne:"≠", neq:"≠", approx:"≈", infty:"∞", to:"→", rightarrow:"→", Rightarrow:"⇒", sum:"∑", prod:"∏", int:"∫", partial:"∂", alpha:"α", beta:"β", gamma:"γ", delta:"δ", Delta:"Δ", epsilon:"ε", theta:"θ", lambda:"λ", mu:"μ", pi:"π", sigma:"σ", phi:"φ", omega:"ω", Omega:"Ω", in:"∈", cup:"∪", cap:"∩", ldots:"…", dots:"…", quad:" ", log:"log", ln:"ln", sin:"sin", cos:"cos", tan:"tan", lim:"lim", max:"max", min:"min", left:"", right:"" };
  function texText(s){
    for (var i = 0; i < 4; i++){
      s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, function(_, a, b){
        var w = function(x){ return /^[\wа-яё.]+$/i.test(x.trim()) ? x.trim() : "(" + x.trim() + ")"; };
        return w(a) + "/" + w(b);
      }).replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)").replace(/\\(?:text|mathrm|mathbf|boxed|operatorname)\s*\{([^{}]*)\}/g, "$1");
    }
    return s.replace(/\\([a-zA-Z]+)/g, function(all, n){ return TEX.hasOwnProperty(n) ? TEX[n] : n; })
      .replace(/\\[,;:! ]/g, " ").replace(/\\([%$#_{}&])/g, "$1");
  }
  function math(src, block){
    var box = el(block ? "div" : "span", block ? "md-math md-math-block" : "md-math");
    var s = texText(src.trim()), re = /([\^_])(?:\{([^{}]*)\}|(\S))/g, last = 0, m;
    while ((m = re.exec(s))){
      box.appendChild(document.createTextNode(s.slice(last, m.index).replace(/[{}]/g, "")));
      box.appendChild(el(m[1] === "^" ? "sup" : "sub", "", m[2] != null ? m[2] : m[3]));
      last = re.lastIndex;
    }
    box.appendChild(document.createTextNode(s.slice(last).replace(/[{}]/g, "")));
    return box;
  }

  /* ---------- строчная разметка ---------- */
  var INLINE = new RegExp([
    "(`+)([\\s\\S]*?[^`])\\1(?!`)",                                   /* 1,2 код */
    "\\\\\\(([\\s\\S]+?)\\\\\\)",                                     /* 3 \( \) */
    "\\$([^\\s$](?:[^$\\n]*?[^\\s$])?)\\$(?!\\d)",                    /* 4 $ $ */
    "!?\\[((?:[^\\[\\]]|\\[[^\\[\\]]*\\])*)\\]\\((https?:\\/\\/(?:[^\\s()]|\\([^\\s()]*\\))+)(?:\\s+\"[^\"]*\")?\\)", /* 5,6 ссылка */
    "(https?:\\/\\/[^\\s<>\"«»\\])]+)",                                /* 7 голый адрес */
    "\\*\\*\\*([^\\s*][\\s\\S]*?)\\*\\*\\*",                            /* 8 */
    "\\*\\*([^\\s][\\s\\S]*?)\\*\\*",                                  /* 9 */
    "__([^\\s_][\\s\\S]*?)__(?![\\p{L}\\p{N}_])", /* 10 */
    "~~([\\s\\S]+?)~~",                                              /* 11 */
    "\\*([^\\s*](?:[^*\\n]*[^\\s*])?)\\*",                            /* 12 */
    "_([^\\s_](?:[^_\\n]*[^\\s_])?)_(?![\\p{L}\\p{N}_])", /* 13 */
    "(<br\\s*\\/?>)",                                                /* 14 */
    "\\\\([\\\\`*_{}\\[\\]()#+\\-.!|~>$])"                           /* 15 экранирование */
  ].join("|"), "giu");
  function image(url, label){
    var im = el("img", "md-image");
    im.src = url;
    im.alt = label || "";
    im.loading = "lazy";
    return im;
  }
  function link(url, label, depth){
    var a = el("a", "md-link");
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    if (label) inline(a, label, depth + 1); else {
      try { var u = new URL(url); a.textContent = u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? "/…" : ""); }
      catch(e){ a.textContent = url; }
    }
    return a;
  }
  function inline(parent, text, depth){
    depth = depth || 0;
    if (depth > 6){ parent.appendChild(document.createTextNode(text)); return; }
    var re = new RegExp(INLINE.source, INLINE.flags), last = 0, m;
    function wrap(tag, body){ var n = el(tag); inline(n, body, depth + 1); parent.appendChild(n); }
    while ((m = re.exec(text))){
      /* подчёркивание внутри слова (snake_case) — не курсив; без lookbehind ради старых iPhone */
      if ((m[10] != null || m[13] != null) && m.index && /[\p{L}\p{N}_]/u.test(text[m.index - 1])){ re.lastIndex = m.index + 1; continue; }
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      last = re.lastIndex;
      if (m[2] != null) parent.appendChild(el("code", "md-code", m[2].trim() || m[2]));
      else if (m[3] != null) parent.appendChild(math(m[3]));
      else if (m[4] != null){
        /* «$5 и $10» — деньги, а не формула */
        if (/[\\^_=+*/<>]|^[a-zA-Z]$/.test(m[4])) parent.appendChild(math(m[4]));
        else { parent.appendChild(document.createTextNode("$")); last = re.lastIndex = m.index + 1; }
      }
      else if (m[6] != null){
        /* m[0] включает необязательный !; отдельный capture не нужен. */
        if (m[0].charAt(0) === "!") parent.appendChild(image(m[6], m[5]));
        else parent.appendChild(link(m[6], m[5], depth));
      }
      else if (m[7] != null){
        var url = m[7].replace(/[.,;:!?'*_]+$/, "");
        last = re.lastIndex = m.index + url.length;
        parent.appendChild(link(url, "", depth));
      }
      else if (m[8] != null){ var b = el("strong"), i = el("em"); inline(i, m[8], depth + 1); b.appendChild(i); parent.appendChild(b); }
      else if (m[9] != null) wrap("strong", m[9]);
      else if (m[10] != null) wrap("strong", m[10]);
      else if (m[11] != null) wrap("del", m[11]);
      else if (m[12] != null) wrap("em", m[12]);
      else if (m[13] != null) wrap("em", m[13]);
      else if (m[14] != null) parent.appendChild(el("br"));
      else parent.appendChild(document.createTextNode(m[15]));
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  /* ---------- блок кода ---------- */
  var CODE_EXTS = { js: "js", javascript: "js", ts: "ts", typescript: "ts", python: "py", py: "py",
    java: "java", c: "c", cpp: "cpp", "c++": "cpp", html: "html", css: "css", json: "json",
    sql: "sql", bash: "sh", sh: "sh", go: "go", rs: "rs", php: "php", ruby: "rb", swift: "swift", kt: "kt", md: "md", xml: "xml" };
  function codeBlock(code, lang, opts){
    var box = el("div", "md-pre"), head = el("div", "md-pre-head");
    head.appendChild(el("span", "", lang || opts.codeLabel || "код"));
    var btn = el("button", "", opts.copyLabel || "Копировать");
    btn.type = "button";
    btn.addEventListener("click", function(ev){
      ev.stopPropagation();
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(code).then(function(){
        btn.textContent = opts.copiedLabel || "Скопировано";
        setTimeout(function(){ btn.textContent = opts.copyLabel || "Копировать"; }, 1500);
      }, function(){});
    });
    head.appendChild(btn);
    var dl = el("button", "", opts.downloadLabel || "Скачать");
    dl.type = "button";
    dl.addEventListener("click", function(ev){
      ev.stopPropagation();
      var ext = CODE_EXTS[String(lang || "").toLowerCase()] || "txt";
      try {
        var blob = new Blob([code], { type: "text/plain;charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var a = el("a"); a.href = url; a.download = "yama-code." + ext;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
      } catch(e){}
    });
    head.appendChild(dl);
    box.appendChild(head);
    var pre = el("pre"); pre.tabIndex = 0; pre.appendChild(el("code", "", code)); box.appendChild(pre);
    return box;
  }

  /* ---------- таблицы ---------- */
  function cells(line){
    var s = line.trim().replace(/^\|/, "").replace(/\|$/, ""), out = [], cur = "", code = false;
    for (var i = 0; i < s.length; i++){
      if (s[i] === "\\" && s[i + 1] === "|"){ cur += "|"; i++; continue; }
      if (s[i] === "`") code = !code;
      if (s[i] === "|" && !code){ out.push(cur.trim()); cur = ""; } else cur += s[i];
    }
    out.push(cur.trim());
    return out;
  }
  var SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
  function table(head, sep, rows){
    var wrap = el("div", "md-table"), tb = el("table"), th = el("thead"), body = el("tbody");
    wrap.tabIndex = 0;
    var align = cells(sep).map(function(c){ return /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : ""; });
    function row(list, tag){
      var tr = el("tr");
      head.forEach(function(_, i){
        var c = el(tag); if (align[i]) c.style.textAlign = align[i];
        inline(c, list[i] || ""); tr.appendChild(c);
      });
      return tr;
    }
    th.appendChild(row(head, "th")); tb.appendChild(th);
    rows.forEach(function(r){ body.appendChild(row(r, "td")); });
    tb.appendChild(body); wrap.appendChild(tb);
    return wrap;
  }

  /* ---------- блоки ---------- */
  var LIST = /^(\s*)([-*+•]|\d{1,4}[.)])\s+(.*)$/, FENCE = /^(\s*)(`{3,}|~{3,})\s*([^`]*)$/;
  function indentOf(s){ return s.replace(/\t/g, "    ").match(/^ */)[0].length; }
  function dedent(line, n){
    line = line.replace(/\t/g, "    ");
    return line.slice(Math.min(n, indentOf(line)));
  }
  function blocks(parent, lines, opts, depth){
    var i = 0, para = [];
    function flush(){
      if (!para.length) return;
      var p = el("p");
      para.forEach(function(l, k){ if (k) p.appendChild(el("br")); inline(p, l.trim()); });
      parent.appendChild(p); para = [];
    }
    while (i < lines.length){
      var line = lines[i], m;
      if (!line.trim()){ flush(); i++; continue; }
      if ((m = line.match(FENCE))){
        flush();
        var pad = m[1].length, mark = m[2], lang = m[3].trim().split(/\s+/)[0], code = []; i++;
        while (i < lines.length && !(lines[i].trim().indexOf(mark) === 0 && /^[`~]+$/.test(lines[i].trim()))){ code.push(dedent(lines[i], pad)); i++; }
        i++; parent.appendChild(codeBlock(code.join("\n"), lang, opts)); continue;
      }
      if (/^\s*(\$\$|\\\[)/.test(line)){
        flush();
        var close = line.trim().indexOf("$$") === 0 ? "$$" : "\\]", body = line.trim().slice(2), from = i; i++;
        while (body.indexOf(close) < 0 && i < lines.length){ body += " " + lines[i]; i++; }
        if (body.indexOf(close) < 0){ para.push(line); i = from + 1; continue; }
        var end = body.indexOf(close);
        parent.appendChild(math(body.slice(0, end), true));
        if (body.slice(end + 2).trim()) para.push(body.slice(end + 2));
        continue;
      }
      if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))){
        flush(); var h = el("h" + Math.min(6, m[1].length + 2), "md-h md-h" + Math.min(4, m[1].length)); inline(h, m[2]); parent.appendChild(h); i++; continue;
      }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)){ flush(); parent.appendChild(el("hr")); i++; continue; }
      if (/^\s{0,3}>/.test(line)){
        flush(); var q = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])){ q.push(lines[i].replace(/^\s{0,3}>\s?/, "")); i++; }
        var bq = el("blockquote"); if (depth < 6) blocks(bq, q, opts, depth + 1); else bq.textContent = q.join("\n");
        parent.appendChild(bq); continue;
      }
      if (line.indexOf("|") >= 0 && i + 1 < lines.length && lines[i + 1].indexOf("-") >= 0 && SEP.test(lines[i + 1]) && cells(line).length === cells(lines[i + 1]).length){
        flush(); var head = cells(line), sep = lines[i + 1], rows = []; i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") >= 0){ rows.push(cells(lines[i])); i++; }
        parent.appendChild(table(head, sep, rows)); continue;
      }
      if ((m = line.match(LIST)) && depth < 8){
        flush();
        var ordered = /\d/.test(m[2]), base = indentOf(line), list = el(ordered ? "ol" : "ul");
        if (ordered && parseInt(m[2], 10) !== 1) list.start = parseInt(m[2], 10);
        while (i < lines.length){
          var it = lines[i].match(LIST);
          if (!it || indentOf(lines[i]) > base + 1 || indentOf(lines[i]) < base || /\d/.test(it[2]) !== ordered) break;
          var content = [it[3]], width = base + it[2].length + 1; i++;
          while (i < lines.length){
            if (!lines[i].trim()){
              var n = i + 1; while (n < lines.length && !lines[n].trim()) n++;
              if (n < lines.length && indentOf(lines[n]) > base){ content.push(""); i++; continue; }
              if (n < lines.length && LIST.test(lines[n]) && indentOf(lines[n]) === base) i = n;
              break;
            }
            if (indentOf(lines[i]) <= base && (LIST.test(lines[i]) || /^\s{0,3}(#{1,6}\s|>|```|~~~|\|)/.test(lines[i]) || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(lines[i]))) break;
            content.push(dedent(lines[i], Math.max(width, base + 2))); i++;
          }
          var li = el("li"), task = content[0].match(/^\[([ xX])\]\s+(.*)$/);
          if (task){ li.className = "md-task"; li.appendChild(el("span", "md-check", task[1] === " " ? "☐" : "☑")); content[0] = task[2]; }
          blocks(li, content, opts, depth + 1); list.appendChild(li);
        }
        parent.appendChild(list); continue;
      }
      para.push(line); i++;
    }
    flush();
  }

  function render(text, opts){
    var root = el("div", "md");
    try { blocks(root, String(text || "").replace(/\r\n?/g, "\n").split("\n"), opts || {}, 0); }
    catch(e){ root.textContent = text; root.style.whiteSpace = "pre-wrap"; }
    return root;
  }
  /* чистый текст для озвучки: без разметки, кода и адресов */
  function plain(text){
    var root = render(text);
    root.querySelectorAll(".md-pre").forEach(function(n){ n.remove(); });
    root.querySelectorAll("p,li,h3,h4,h5,h6,tr,td,th").forEach(function(n){ n.appendChild(document.createTextNode(/^T[DH]$/.test(n.tagName) ? ", " : "\n")); });
    return root.textContent.replace(/\n{2,}/g, "\n").trim();
  }
  window.YamaMarkdown = { render: render, plain: plain };
})();
