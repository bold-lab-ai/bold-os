// The search box: in the masthead (partials/masthead.njk) and under the title on the
// home page, any [data-search-box], shown to whoever is signed in (base.njk loads it),
// GitHub-style: typing offers to search the section you're in, everywhere, or
// another section (BoldSearch.SCOPES); Enter or Tab, or a click, opens search.html?q=&in=.
// "in:<scope>" in the text picks the section too. "/" focuses the box.
window.BoldSearch = (function(){
  var esc = BOLD.escapeHtml;
  // Where one can search: key, label, and the pages that belong to it.
  var SCOPES = [
    { key: 'boldiquette', label: 'BOLDiquette', pages: /^boldiquette\.html$/ },
    { key: 'guides', label: 'How to', pages: /^guides?\.html$/ },
    { key: 'skills', label: 'Agent skills', pages: /^skills?\.html$/ },
    { key: 'events', label: 'Events', pages: /^(events?|session|talk|calendar|event-.*)\.html$/ },
    { key: 'rota', label: 'Group meetings', pages: /^group-meetings\.html$/ },
    { key: 'projects', label: 'Projects', pages: /^(projects?|project-meetings|projects-register)\.html$/ },
    { key: 'problems', label: 'Problem Bank', pages: /^problems\.html$/ },
    { key: 'benchmarks', label: 'Evaluator releases', pages: /^benchmarks\.html$/ },
    { key: 'gpu-servers', label: 'GPU servers', pages: /^gpu-servers?\.html$/ },
    { key: 'people', label: 'People', pages: /^(people|join-requests)\.html$/ },
    { key: 'partnerships', label: 'Partnerships', pages: /^partnerships\.html$/ },
    { key: 'board', label: 'Internal Review', pages: /^(audit-board|how-to-submit-a-paper)\.html$/ },
    { key: 'conversations', label: 'Conversations', pages: /^conversations\.html$/ },
    { key: 'comments', label: 'Comments', pages: /^comments\.html$/ },
  ];
  // The lists with the shared pages (collections.js), before Conversations and Comments.
  SCOPES.splice.apply(SCOPES, [SCOPES.length - 2, 0].concat(BoldCollections.all.filter(function(d){ return d.own; }).map(function(d){
    return { key: d.key, label: d.title, pages: { test: function(p){ return p === d.page || p === d.itemPage; } } };
  })));
  // The other rotas (rota-kinds.js), after the group meetings'.
  SCOPES.splice.apply(SCOPES, [SCOPES.map(function(s){ return s.key; }).indexOf('rota') + 1, 0].concat(BoldRotas.all.filter(function(r){ return !r.first; }).map(function(r){
    return { key: r.search, label: r.title, pages: { test: function(p){ return p === r.page; } } };
  })));
  function scope(key){ return SCOPES.filter(function(s){ return s.key === key; })[0] || null; }
  // The section the page you're on belongs to, or null.
  function here(){
    var page = location.pathname.split('/').pop() || 'index.html';
    if (page === 'search.html') return scope(new URLSearchParams(location.search).get('in'));
    return SCOPES.filter(function(s){ return s.pages.test(page); })[0] || null;
  }
  // "in:skills foo" → { q: 'foo', in: 'skills' }.
  function parse(text){
    var m = /(^|\s)in:(\S+)/.exec(text), key = m && scope(m[2].toLowerCase()) ? m[2].toLowerCase() : '';
    return { q: (key ? text.replace(m[0], ' ') : text).replace(/\s+/g, ' ').trim(), in: key };
  }
  function href(q, key){ return 'search.html?q=' + encodeURIComponent(q) + (key ? '&in=' + key : ''); }

  function mountAll(){
    var boxes = document.querySelectorAll('[data-search-box]');
    Array.prototype.forEach.call(boxes, mount);
    var show = function(on){ Array.prototype.forEach.call(boxes, function(b){ b.hidden = !on; }); };
    // Shown at once from the last sign-in (as the masthead's name is); auth decides.
    var hint = null;
    try { hint = BOLD.authHint && BOLD.authHint(); } catch (e){}
    show(!!hint);
    BOLD.onUser(function(user){ show(!!user); });
    // "/" anywhere but in a text box focuses the first one on show.
    document.addEventListener('keydown', function(e){
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      var t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      var input = Array.prototype.map.call(boxes, function(b){ return b.querySelector('.ms-input'); })
        .filter(function(i){ return i && i.offsetParent; }).pop();
      if (input) { e.preventDefault(); input.focus(); }
    });
  }

  function mount(box){
    var cur = here();
    box.innerHTML = '<form class="ms-form" action="search.html" role="search">' +
      '<input class="ms-input" name="q" type="search" placeholder="Search' + (cur ? ' ' + esc(cur.label) : '') + '" aria-label="Search BOLD.OS" autocomplete="off" spellcheck="false">' +
      '<kbd class="ms-key" aria-hidden="true">/</kbd></form><ul class="ms-menu" role="listbox" hidden></ul>';
    var input = box.querySelector('.ms-input'), menu = box.querySelector('.ms-menu'), rows = [], active = 0;
    if (location.pathname.split('/').pop() === 'search.html') input.value = new URLSearchParams(location.search).get('q') || '';

    function options(){
      var p = parse(input.value);
      if (!p.q) return [];
      if (p.in) return [{ q: p.q, key: p.in, label: scope(p.in).label }];
      var out = cur ? [{ q: p.q, key: cur.key, label: cur.label }] : [];
      out.push({ q: p.q, key: '', label: 'Everywhere' });
      SCOPES.forEach(function(s){ if (!cur || s.key !== cur.key) out.push({ q: p.q, key: s.key, label: s.label }); });
      return out;
    }
    function draw(){
      rows = options();
      if (active >= rows.length) active = 0;
      menu.hidden = !rows.length;
      menu.innerHTML = rows.map(function(r, i){
        return '<li role="option" class="ms-row' + (i === active ? ' is-active' : '') + '" data-i="' + i + '"' + (i === active ? ' aria-selected="true"' : '') + '>' +
          '<span class="ms-q">' + esc(r.q) + '</span><span class="ms-where">' + (r.key ? 'in ' + esc(r.label) : esc(r.label)) + '</span></li>';
      }).join('');
    }
    function go(r){ if (r) location.href = href(r.q, r.key); }
    input.addEventListener('input', function(){ active = 0; draw(); });
    input.addEventListener('focus', draw);
    input.addEventListener('blur', function(){ setTimeout(function(){ menu.hidden = true; }, 150); });
    input.addEventListener('keydown', function(e){
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!rows.length) return;
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; draw();
      } else if ((e.key === 'Tab' && !e.shiftKey || e.key === 'Enter') && !menu.hidden && rows.length) {
        // Tab, like Enter, opens the highlighted place.
        e.preventDefault(); go(rows[active]);
      } else if (e.key === 'Escape') { menu.hidden = true; input.blur(); }
    });
    box.querySelector('form').addEventListener('submit', function(e){ e.preventDefault(); go(rows[active] || options()[0]); });
    // The row under the pointer is the highlighted one, for Enter and Tab too.
    menu.addEventListener('mousemove', function(e){
      var li = e.target.closest('.ms-row'), i = li ? +li.getAttribute('data-i') : active;
      if (i !== active) { active = i; draw(); }
    });
    menu.addEventListener('mousedown', function(e){
      var li = e.target.closest('.ms-row');
      if (li) { e.preventDefault(); go(rows[+li.getAttribute('data-i')]); }
    });
  }

  return { SCOPES: SCOPES, scope: scope, parse: parse, href: href, mountAll: mountAll };
})();
BoldSearch.mountAll();
