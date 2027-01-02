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


  /* ---------- графики: блок ```chart (JSON) → SVG ---------- */
  var CHART_COLORS = ["#5b8def", "#f2994a", "#4caf7d", "#9b7ede", "#e56b9f", "#3bb8b0"];
  function chartEsc(s){
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function chartFmt(v){
    var n = Number(v);
    if (!isFinite(n)) return "0";
    var r = Math.round(n * 100) / 100;
    if (Math.abs(r) >= 10000) r = Math.round(r);
    return String(r);
  }
  function chartNice(max){
    if (!(max > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log(max) / Math.LN10)), steps = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10], i;
    for (i = 0; i < steps.length; i++) if (max <= steps[i] * p) return steps[i] * p;
    return 10 * p;
  }
  function chartNums(a){
    var out = [];
    for (var i = 0; i < a.length; i++){ var n = Number(a[i]); out.push(isFinite(n) ? n : 0); }
    return out;
  }
  function chartBlock(src, opts){
    try { return chartRender(src, opts); } catch (e) {
      try { return codeBlock(src, "chart", opts); } catch (e2) {
        var box = el("div", "md-pre"), pre = el("pre");
        pre.appendChild(el("code", "", src)); box.appendChild(pre);
        return box;
      }
    }
  }
  function chartSvg(type, labels, series, aria){
    var W = 560, H = 300, L = 48, R = 12, T = 10, B = 30;
    var plotW = W - L - R, plotH = H - T - B;
    function r2(x){ return Math.round(x * 100) / 100; }
    var out = ['<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + chartEsc(aria || "chart") + '" preserveAspectRatio="xMidYMid meet">'];
    if (type === "pie"){
      var data = series[0].data, total = 0, i;
      for (i = 0; i < data.length; i++) if (data[i] > 0) total += data[i];
      if (!(total > 0)) throw new Error("empty pie");
      var cx = W / 2, cy = H / 2, rad = Math.min(W, H) / 2 - 42, positive = 0;
      data.forEach(function(x){ if (x > 0) positive++; });
      if (positive === 1){
        out.push('<circle cx="' + r2(cx) + '" cy="' + r2(cy) + '" r="' + r2(rad) + '" fill="' + CHART_COLORS[0] + '"/>');
      } else {
        var ang = -Math.PI / 2;
        data.forEach(function(x, idx){
          if (!(x > 0)) return;
          var frac = x / total, a2 = ang + frac * Math.PI * 2;
          var x1 = cx + rad * Math.cos(ang), y1 = cy + rad * Math.sin(ang);
          var x2 = cx + rad * Math.cos(a2), y2 = cy + rad * Math.sin(a2);
          out.push('<path d="M ' + r2(cx) + " " + r2(cy) + " L " + r2(x1) + " " + r2(y1) + " A " + r2(rad) + " " + r2(rad) + " 0 " + (frac > 0.5 ? 1 : 0) + " 1 " + r2(x2) + " " + r2(y2) + ' Z" fill="' + CHART_COLORS[idx % CHART_COLORS.length] + '"/>');
          if (frac >= 0.04){
            var mid = (ang + a2) / 2, lx = cx + (rad + 14) * Math.cos(mid), ly = cy + (rad + 14) * Math.sin(mid);
            out.push('<text x="' + r2(lx) + '" y="' + r2(ly + 4) + '" text-anchor="' + (lx >= cx ? "start" : "end") + '">' + chartEsc((labels[idx] || String(idx + 1)) + " · " + Math.round(frac * 100) + "%") + "</text>");
          }
          ang = a2;
        });
      }
      out.push("</svg>");
      return out.join("");
    }
    var vmin = 0, vmax = 0;
    series.forEach(function(s){ s.data.forEach(function(x){ if (x < vmin) vmin = x; if (x > vmax) vmax = x; }); });
    var hi = chartNice(vmax), lo = vmin < 0 ? -chartNice(-vmin) : 0;
    if (hi <= lo) hi = lo + 1;
    function Y(v){ return T + plotH * (1 - (v - lo) / (hi - lo)); }
    var g;
    for (g = 0; g <= 4; g++){
      var gv = lo + (hi - lo) * g / 4, gy = r2(Y(gv));
      var isZero = Math.abs(gv) < 1e-9 && lo < 0;
      out.push('<line class="' + (isZero ? "zero" : "grid") + '" x1="' + L + '" y1="' + gy + '" x2="' + (L + plotW) + '" y2="' + gy + '"/>');
      out.push('<text x="' + (L - 6) + '" y="' + r2(Y(gv) + 4) + '" text-anchor="end">' + chartEsc(chartFmt(gv)) + "</text>");
    }
    if (lo < 0 && hi > 0) out.push('<line class="zero" x1="' + L + '" y1="' + r2(Y(0)) + '" x2="' + (L + plotW) + '" y2="' + r2(Y(0)) + '"/>');
    var n = labels.length, step = n > 10 ? Math.ceil(n / 10) : 1, groupW = plotW / Math.max(1, n), gi;
    for (gi = 0; gi < n; gi += step){
      out.push('<text x="' + r2(L + groupW * gi + groupW / 2) + '" y="' + (T + plotH + 18) + '" text-anchor="middle">' + chartEsc(labels[gi]) + "</text>");
    }
    if (type === "bar"){
      var slot = groupW / series.length, bw = Math.max(2, Math.min(30, slot * 0.72));
      series.forEach(function(s, sIdx){
        var color = CHART_COLORS[sIdx % CHART_COLORS.length];
        for (var j = 0; j < s.data.length && j < n; j++){
          var v = s.data[j], bx = L + groupW * j + (groupW - bw * series.length) / 2 + sIdx * slot + (slot - bw) / 2;
          var yTop = Y(Math.max(v, 0)), yBot = Y(Math.min(v, 0));
          out.push('<rect x="' + r2(bx) + '" y="' + r2(yTop) + '" width="' + r2(bw) + '" height="' + r2(Math.max(0.5, yBot - yTop)) + '" rx="2" fill="' + color + '"/>');
          if (series.length === 1 && n <= 14){
            out.push('<text x="' + r2(bx + bw / 2) + '" y="' + r2(v >= 0 ? yTop - 4 : yBot + 12) + '" text-anchor="middle">' + chartEsc(chartFmt(v)) + "</text>");
          }
        }
      });
    } else {
      series.forEach(function(s, sIdx){
        var color = CHART_COLORS[sIdx % CHART_COLORS.length], pts = [];
        s.data.forEach(function(v, j){
          if (j >= n) return;
          pts.push(r2(L + groupW * j + groupW / 2) + "," + r2(Y(v)));
        });
        if (pts.length) out.push('<polyline fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + pts.join(" ") + '"/>');
        s.data.forEach(function(v, j){
          if (j >= n) return;
          out.push('<circle cx="' + r2(L + groupW * j + groupW / 2) + '" cy="' + r2(Y(v)) + '" r="3" fill="' + color + '"/>');
        });
      });
    }
    out.push("</svg>");
    return out.join("");
  }
  function chartRender(src, opts){
    var spec = JSON.parse(src);
    if (!spec || typeof spec !== "object") throw new Error("bad spec");
    var aliases = { bar: "bar", bars: "bar", "столбцы": "bar", "столбчатый": "bar",
      line: "line", lines: "line", "линии": "line", "график": "line",
      pie: "pie", donut: "pie", doughnut: "pie", "круг": "pie", "доли": "pie" };
    var type = aliases[String(spec.type || "bar").toLowerCase()] || "";
    if (!type) throw new Error("bad type");
    var labels = Array.isArray(spec.labels) ? spec.labels.slice(0, 60).map(function(x){ return String(x == null ? "" : x); }) : [];
    var series = [];
    if (Array.isArray(spec.series)){
      spec.series.slice(0, 6).forEach(function(s){
        if (!s || typeof s !== "object") return;
        var data = chartNums(Array.isArray(s.data) ? s.data : (Array.isArray(s.values) ? s.values : [])).slice(0, 120);
        if (data.length) series.push({ name: String(s.name == null ? (s.label == null ? "" : s.label) : s.name), data: data });
      });
    }
    if (!series.length && Array.isArray(spec.values)) series.push({ name: String(spec.name || ""), data: chartNums(spec.values).slice(0, 120) });
    if (!series.length) throw new Error("no data");
    var maxLen = 0;
    series.forEach(function(s){ if (s.data.length > maxLen) maxLen = s.data.length; });
    while (labels.length < maxLen) labels.push(String(labels.length + 1));
    var title = spec.title ? String(spec.title) : "";
    var unit = spec.unit ? String(spec.unit) : "";
    var head = title ? (unit ? title + " (" + unit + ")" : title) : unit;
    var wrap = el("div", "md-chart");
    if (head) wrap.appendChild(el("div", "md-chart-title", head));
    var holder = el("div", "md-chart-svg");
    holder.innerHTML = chartSvg(type, labels, series, head || title);
    wrap.appendChild(holder);
    var legend = [];
    if (type === "pie"){
      series[0].data.forEach(function(v, idx){
        if (v > 0) legend.push({ name: labels[idx] || String(idx + 1), color: CHART_COLORS[idx % CHART_COLORS.length] });
      });
    } else if (series.length > 1 || (series.length === 1 && series[0].name)){
      series.forEach(function(s, idx){ legend.push({ name: s.name || String(idx + 1), color: CHART_COLORS[idx % CHART_COLORS.length] }); });
    }
    if (legend.length){
      var lg = el("div", "md-chart-legend");
      legend.forEach(function(it){
        var sp = el("span", "md-chart-legend-item");
        var dot = el("i", "md-chart-dot"); dot.style.background = it.color;
        sp.appendChild(dot); sp.appendChild(document.createTextNode(it.name)); lg.appendChild(sp);
      });
      wrap.appendChild(lg);
    }
    return wrap;
  }


  /* ---------- уточняющий вопрос кнопками: блок ```ask (JSON) ---------- */
  function askBlock(src, opts){
    try {
      var spec = JSON.parse(src);
      if (!spec || typeof spec !== "object") throw new Error("bad spec");
      var q = String(spec.question || "").trim();
      var raw = Array.isArray(spec.options) ? spec.options : [];
      var options = [];
      raw.slice(0, 4).forEach(function(o){
        var s = String(o == null ? "" : o).trim();
        if (s) options.push(s.slice(0, 120));
      });
      if (!q || options.length < 2) throw new Error("bad ask");
      var card = el("div", "md-ask");
      card.appendChild(el("div", "md-ask-q", q));
      var box = el("div", "md-ask-opts");
      options.forEach(function(label){
        var b = el("button", "md-ask-opt", label);
        b.type = "button";
        if (b.setAttribute) b.setAttribute("data-ask", label); else b._askValue = label;
        box.appendChild(b);
      });
      if (spec.custom !== false && spec.allowCustom !== false){
        var c = el("button", "md-ask-opt md-ask-custom", (opts && opts.askCustomLabel) || "Свой ответ…");
        c.type = "button";
        box.appendChild(c);
      }
      card.appendChild(box);
      return card;
    } catch (e) {
      try { return codeBlock(src, "ask", opts); } catch (e2) {
        var bx = el("div", "md-pre"), pre = el("pre");
        pre.appendChild(el("code", "", src)); bx.appendChild(pre);
        return bx;
      }
    }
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
        i++; var lg = lang ? String(lang).toLowerCase() : ""; parent.appendChild(lg === "chart" ? chartBlock(code.join("\n"), opts) : lg === "ask" ? askBlock(code.join("\n"), opts) : codeBlock(code.join("\n"), lang, opts)); continue;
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
    root.querySelectorAll(".md-chart").forEach(function(n){ n.remove(); });
    root.querySelectorAll(".md-ask").forEach(function(n){ n.remove(); });
    root.querySelectorAll("p,li,h3,h4,h5,h6,tr,td,th").forEach(function(n){ n.appendChild(document.createTextNode(/^T[DH]$/.test(n.tagName) ? ", " : "\n")); });
    return root.textContent.replace(/\n{2,}/g, "\n").trim();
  }
  window.YamaMarkdown = { render: render, plain: plain };
})();
