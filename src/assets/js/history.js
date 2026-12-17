// A document's history — the versions the server records for it
// (<collection>/<id>/versions, see recordVersions in functions/index.js) — as a
// panel any page can show: the latest few (all on request), newest first, who and when, the note, and on click
// what changed since the version before (line by line for text; a list of
// files { path, content } file by file; anything else as JSON). PIs/admins (or
// whoever the page says) can restore a version: the page writes its content
// back, which is recorded as a new version, so history is never rewritten.
//
// BoldHistory.mount(el, { ref, fields: { key: 'Label', … } (shown first, in
// order), flatten: data → { 'Label': text, … } (optional: what to compare, for
// content that isn't one field per label), canRestore: () => bool,
// restore: (version) => Promise, view: (version) => void (optional: shows the page as
// it was then, like checking out an earlier commit) }) → { stop }. A version made from someone's
// proposed change (guides) names them too.
window.BoldHistory = (function(){
  var esc = BOLD.escapeHtml;
  var META = ['updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'changeNote', 'proposedBy', 'probation', 'byAgent', 'agentEdit'];
  var CONTEXT = 3, MAX_LINES = 400, MAX_CELLS = 4e6, FIRST = 3;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function when(ms){
    var d = new Date(ms);
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  // Line diff of a and b → [{ op: ' ' | '-' | '+', text }], or null when too big to compare.
  function lineDiff(a, b){
    var A = a === '' ? [] : String(a).split('\n'), B = b === '' ? [] : String(b).split('\n');
    var pre = 0;
    while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
    var suf = 0;
    while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
    var a1 = A.slice(pre, A.length - suf), b1 = B.slice(pre, B.length - suf);
    var n = a1.length, m = b1.length;
    if (n * m > MAX_CELLS) return null;
    // Longest common subsequence, from the end.
    var L = [];
    for (var i = 0; i <= n; i++) L.push(new Uint32Array(m + 1));
    for (i = n - 1; i >= 0; i--) for (var j = m - 1; j >= 0; j--)
      L[i][j] = a1[i] === b1[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var out = A.slice(0, pre).map(function(t){ return { op: ' ', text: t }; });
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a1[i] === b1[j]) { out.push({ op: ' ', text: a1[i] }); i++; j++; }
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) { out.push({ op: '-', text: a1[i] }); i++; }
      else { out.push({ op: '+', text: b1[j] }); j++; }
    }
    return out.concat(A.slice(A.length - suf).map(function(t){ return { op: ' ', text: t }; }));
  }

  // A changed line, before and after → [before, after] as HTML with the words
  // that differ marked; null when they share no words or are too long to compare.
  function wordMarks(a, b){
    var A = a.split(/(\s+)/), B = b.split(/(\s+)/), n = A.length, m = B.length;
    if (n * m > 40000) return null;
    var L = [];
    for (var i = 0; i <= n; i++) L.push(new Uint16Array(m + 1));
    for (i = n - 1; i >= 0; i--) for (var j = m - 1; j >= 0; j--)
      L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var ha = '', hb = '', common = false;
    var mark = function(t){ return /\S/.test(t) ? '<span class="hist-word">' + esc(t) + '</span>' : esc(t); };
    i = 0; j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) { if (/\S/.test(A[i])) common = true; ha += esc(A[i]); hb += esc(B[j]); i++; j++; }
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) { ha += mark(A[i]); i++; }
      else { hb += mark(B[j]); j++; }
    }
    return common ? [ha, hb] : null;
  }

  // As GitHub shows a diff: the changed lines with CONTEXT lines around them, in hunks, numbered before and after. Where
  // lines were removed and as many added in their place, the changed words are marked.
  function diffHtml(a, b){
    var d = lineDiff(a, b);
    if (!d) return '<p class="hist-note">Too long to compare line by line.</p>';
    for (var r = 0; r < d.length;) {
      var dels = 0, adds = 0;
      while (r + dels < d.length && d[r + dels].op === '-') dels++;
      while (r + dels + adds < d.length && d[r + dels + adds].op === '+') adds++;
      if (dels && dels === adds) for (var q = 0; q < dels; q++) {
        var w = wordMarks(d[r + q].text, d[r + dels + q].text);
        if (w) { d[r + q].html = w[0]; d[r + dels + q].html = w[1]; }
      }
      r += Math.max(1, dels + adds);
    }
    // Line numbers, before and after, as GitHub shows them: every line counted, the elided ones too.
    var oldN = 0, newN = 0;
    d.forEach(function(x){ if (x.op !== '+') x.o = ++oldN; if (x.op !== '-') x.n = ++newN; });
    var keep = d.map(function(){ return false; });
    d.forEach(function(x, k){ if (x.op !== ' ') for (var c = Math.max(0, k - CONTEXT); c <= Math.min(d.length - 1, k + CONTEXT); c++) keep[c] = true; });
    // Hunks, as git and GitHub show them: each run of kept lines under its header, @@ -A,B +C,D @@ (B, D:
    // its lines before and after; A, C: the first of each, or the line before when there are none; ",1" left out).
    var range = function(start, n){ return start + (n === 1 ? '' : ',' + n); };
    var html = '', shown = 0;
    for (var k = 0; k < d.length;) {
      if (!keep[k]) { k++; continue; }
      var end = k; while (end < d.length && keep[end]) end++;
      var run = d.slice(k, end), olds = run.filter(function(x){ return x.o; }), news = run.filter(function(x){ return x.n; });
      var before = d.slice(0, k);
      var oPrev = before.reduce(function(t, x){ return x.o || t; }, 0), nPrev = before.reduce(function(t, x){ return x.n || t; }, 0);
      html += '<div class="hist-hunk">@@ -' + range(olds.length ? olds[0].o : oPrev, olds.length) + ' +' + range(news.length ? news[0].n : nPrev, news.length) + ' @@</div>';
      for (; k < end; k++) {
        if (shown >= MAX_LINES) { html += '<div class="hist-gap">… and more</div>'; k = d.length; break; }
        var cls = d[k].op === '+' ? 'hist-add' : d[k].op === '-' ? 'hist-del' : 'hist-ctx';
        html += '<div class="' + cls + '"><span class="hist-ln">' + (d[k].o || '') + '</span><span class="hist-ln">' + (d[k].n || '') + '</span>' +
          '<span class="hist-op">' + (d[k].op === ' ' ? '' : d[k].op) + '</span><span class="hist-text">' + (d[k].html || esc(d[k].text) || ' ') + '</span></div>';
        shown++;
      }
    }
    return '<pre class="hist-diff">' + html + '</pre>';
  }

  function isFiles(v){ return Array.isArray(v) && v.every(function(f){ return f && typeof f.path === 'string' && typeof f.content === 'string'; }); }
  function asText(v){ return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2); }

  // What changed from `prev` (null: nothing before) to `cur`, field by field.
  function changesHtml(prev, cur, fields){
    prev = prev || {}; cur = cur || {};
    var keys = Object.keys(fields).concat(Object.keys(prev).concat(Object.keys(cur)).sort())
      .filter(function(k, i, all){ return all.indexOf(k) === i && META.indexOf(k) === -1; });
    var parts = [];
    keys.forEach(function(k){
      var a = prev[k], b = cur[k], label = fields[k] || k;
      if (JSON.stringify(a) === JSON.stringify(b)) return;
      if (isFiles(a || []) && isFiles(b || [])) {
        var byPath = function(list){ var o = {}; (list || []).forEach(function(f){ o[f.path] = f.content; }); return o; };
        var pa = byPath(a), pb = byPath(b);
        Object.keys(pa).concat(Object.keys(pb)).filter(function(p, i, all){ return all.indexOf(p) === i; }).sort().forEach(function(p){
          if (pa[p] === pb[p]) return;
          var what = !(p in pa) ? 'added' : !(p in pb) ? 'removed' : 'changed';
          parts.push('<div class="hist-field"><p class="hist-label">' + esc(label) + ' · <code>' + esc(p) + '</code> ' + what + '</p>' + diffHtml(pa[p] || '', pb[p] || '') + '</div>');
        });
        return;
      }
      parts.push('<div class="hist-field"><p class="hist-label">' + esc(label) + '</p>' + diffHtml(asText(a), asText(b)) + '</div>');
    });
    return parts.join('') || '<p class="hist-note">No change to the content.</p>';
  }

  function mount(el, opts){
    var fields = opts.fields || {};
    var flat = opts.flatten || function(d){ return d; };
    var versions = [], loaded = false, open = null, all = false;

    function who(v){
      return (v.by ? esc(v.by.name || v.by.email) + (window.BOLD && BOLD.agents ? BOLD.agents.tagHtml(v) : '') : 'Someone outside the site') +
        (v.proposedBy ? ', proposed by ' + esc(v.proposedBy.name || v.proposedBy.email) : '');
    }
    function kindLabel(v){ return v.kind === 'created' ? 'Added' : v.kind === 'deleted' ? 'Deleted' : 'Edited'; }

    // Versions, and anything else the page lists among them (opts.extras(): resolved
    // comments, say: [{ id, at, head, msg, body }], as HTML), newest first.
    function entries(){
      var list = versions.map(function(v, i){ return { v: v, i: i, at: v.at }; });
      (opts.extras ? opts.extras() : []).forEach(function(x){ list.push({ x: x, at: x.at }); });
      return list.sort(function(a, b){ return b.at - a.at; });
    }
    function extraHtml(x){
      var isOpen = 'x:' + x.id === open;
      return '<li class="hist-item hist-extra' + (isOpen ? ' is-open' : '') + '">' +
        '<button type="button" class="hist-head" data-id="x:' + esc(x.id) + '" aria-expanded="' + isOpen + '">' +
          '<span class="hist-when">' + when(x.at) + '</span><span class="hist-who">' + x.head + '</span>' +
          (x.msg ? '<span class="hist-msg">' + x.msg + '</span>' : '') + '</button>' +
        (isOpen ? '<div class="hist-body">' + x.body + '</div>' : '') + '</li>';
    }
    function render(){
      if (!loaded) { el.innerHTML = '<p class="hist-note">Loading…</p>'; return; }
      var list = entries();
      if (!list.length) { el.innerHTML = '<p class="hist-note">No changes recorded yet. Changes are kept from 10 October 2026 on.</p>'; return; }
      el.innerHTML = '<ol class="hist-list">' + list.slice(0, all ? list.length : FIRST).map(function(e){
        if (e.x) return extraHtml(e.x);
        var v = e.v, i = e.i;
        var isOpen = v.id === open;
        var restore = i > 0 && v.kind !== 'deleted' && isOpen ?
          (opts.view ? '<button type="button" class="btn-text hist-view">View the page then</button> ' : '') +
          '<button type="button" class="btn-text hist-restore"' + (opts.canRestore() ? '' : ' disabled title="You can’t edit this"') + '>Restore this version</button>' : '';
        return '<li class="hist-item' + (isOpen ? ' is-open' : '') + '">' +
          '<button type="button" class="hist-head" data-id="' + esc(v.id) + '" aria-expanded="' + isOpen + '">' +
            '<span class="hist-when">' + when(v.at) + '</span>' +
            '<span class="hist-who">' + kindLabel(v) + ' by ' + who(v) + (i === 0 ? ' · current' : '') + '</span>' +
            (v.note ? '<span class="hist-msg">' + esc(v.note) + '</span>' : '') +
          '</button>' +
          (isOpen ? '<div class="hist-body">' + restore + changesHtml(versions[i + 1] ? flat(versions[i + 1].data) : null, v.kind === 'deleted' ? null : flat(v.data), fields) + '</div>' : '') +
          '</li>';
      }).join('') + '</ol>' +
        (list.length > FIRST ? '<button type="button" class="btn-text hist-more">' + (all ? 'Show only the latest ' + FIRST : 'Show all ' + list.length) + '</button>' : '');
    }

    el.addEventListener('click', function(e){
      if (e.target.closest('.hist-more')) { all = !all; render(); return; }
      var head = e.target.closest('.hist-head');
      if (head) { var id = head.getAttribute('data-id'); open = open === id ? null : id; render(); return; }
      if (e.target.closest('.hist-view') && opts.view) { opts.view(versions.filter(function(x){ return x.id === open; })[0]); return; }
      var btn = e.target.closest('.hist-restore');
      if (btn && opts.canRestore()) {
        var v = versions.filter(function(x){ return x.id === open; })[0];
        if (!v || !window.confirm('Restore the version from ' + when(v.at) + '? It becomes the current one; nothing in the history is lost.')) return;
        btn.disabled = true;
        opts.restore(v).then(function(){ open = null; }).catch(function(err){
          console.error('[BOLD History] restoring a version failed', err);
          window.alert('Couldn’t restore that version — try again.');
          btn.disabled = false;
        });
      }
    });

    render();
    var stop = opts.ref.collection('versions').orderBy('at', 'desc').limit(200).onSnapshot(function(snap){
      versions = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      loaded = true;
      render();
    }, function(err){
      console.error('[BOLD History] loading the history failed', err);
      el.innerHTML = '<p class="hist-note">Couldn’t load the history.</p>';
    });
    return { stop: stop, when: when, refresh: function(){ if (loaded) render(); } };
  }

  return { mount: mount, when: when, lineDiff: lineDiff, diffHtml: diffHtml, changesHtml: changesHtml };
})();
