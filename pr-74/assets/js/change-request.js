// Ask Sofya to change it: select something on any page, say what should change, and it becomes a feature request on
// BOLD OS's board that Sofya starts building at once (docs/BUILD.md), in the card's conversation. Nothing of its own on
// the server: the card is added as the home page's report is (pages/index.js), its conversation opened (commentConversation)
// and the build started (buildSession), all as the person. For whoever may do those: Projects' and Conversations' Edit.
// What's selected goes with it, marked in the part of the page it's in (htmlOf), unless they untick it: the lab reads the
// card; the box shows all that goes. On a page with things only some people
// read (PRIVATE, and those never monitored: monitor-things.js) it starts unticked, and only the page's name goes.
window.BoldChange = (function(){
  var BOARD = window.BOLD_OS_BOARD || '', MAX_QUOTE = 1000, MAX_TEXT = 4000, MAX_HTML = 6000;
  var PRIVATE = ['index.html', 'conversations.html', 'notifications.html', 'comments.html', 'search.html', 'calendar.html', 'service-desk-card.html', 'agent-action.html'];
  var ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 13l.7-2.8 7-7 2.1 2.1-7 7z"/><path d="M9.3 4.6l2.1 2.1"/></svg>';

  // Pure: an address's page, as a file.
  function fileOf(path){ var f = String(path || '').split('/').pop() || 'index.html'; return /\.html$/.test(f) ? f : f + '.html'; }
  function isPrivate(path){ var f = fileOf(path); return PRIVATE.indexOf(f) >= 0 || !!(window.BoldThings && BoldThings.NEVER.indexOf(f) >= 0); }
  // Pure: the card's title: what they ask, its first line, shortened.
  function titleOf(text){
    var line = String(text || '').split('\n').map(function(l){ return l.replace(/^[\s>#*•-]+/, '').trim(); }).filter(Boolean)[0] || '';
    return 'Feature request: ' + (line.length > 120 ? line.slice(0, 117).replace(/\s+\S*$/, '') + '…' : line);
  }
  // What's shown, kept from ending its block, tagging anyone or giving an email address.
  function block(lang, t){ return '```' + lang + '\n' + String(t || '').replace(/`{3,}/g, '``').replace(/@\[/g, '@ [').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '(email)') + '\n```'; }
  // Pure: the card's description. about: { page, url, code, source, device, heading, quote, html }; the last three, and the
  // address, only with what was selected (withText).
  function notesOf(text, about, withText){
    return '### What I want to change\n' + text + '\n\n' + whereOf(about, withText);
  }
  function whereOf(about, withText){
    var where = withText ? '[' + about.page.replace(/[\[\]]/g, '') + '](' + about.url + ')' : about.page;
    return '### Where\n' + where + (withText && about.heading ? ', under “' + about.heading + '”' : '') +
      (withText && about.quote ? '\n\nWhat I selected there:\n\n' + block('', about.quote) : '') +
      '\n\n### For ' + BOLD.agents.name('sofya') + '\n' + [about.code ? 'In the page: `' + about.code + '`' : '', (about.source || []).length ? 'Drawn by: ' + about.source.map(function(f){ return '`' + f + '`'; }).join(', ') : '', about.device ? 'Seen on: ' + about.device : '']
        .filter(Boolean).map(function(l){ return '- ' + l; }).join('\n') +
      (withText && about.html ? '\n\nThe part of the page it’s in, as it was on screen, with what I selected in `<selected>`. Most of it is drawn by scripts, so change them, not this:\n\n' + block('html', about.html) : '');
  }
  // The part of the page around what's selected, as HTML: the largest that fits in MAX_HTML, what's selected marked. Only
  // what's on screen: no hidden parts, addresses' parameters, values or what's typed; attributes that say something of the code.
  function htmlOf(range, max){
    var esc = BOLD.escapeHtml, BIG = {};
    function shown(el){ var c = getComputedStyle(el); return c.display !== 'none' && c.visibility !== 'hidden'; }
    function draw(top, limit){
      var out = '';
      function put(t){ out += t; if (limit && out.length > limit) throw BIG; }
      (function walk(n){
        if (n.nodeType === 3) {
          var t = n.nodeValue, on = range.intersectsNode(n), a = on ? (n === range.startContainer ? range.startOffset : 0) : 0, z = on ? (n === range.endContainer ? range.endOffset : t.length) : 0;
          var say = function(x){ return esc(x.replace(/\s+/g, ' ')); };
          put(say(t.slice(0, a)) + (t.slice(a, z).trim() ? '<selected>' + say(t.slice(a, z)) + '</selected>' : say(t.slice(a, z))) + say(t.slice(z)));
          return;
        }
        var tag = n.nodeType === 1 ? n.localName : '';
        if (!tag || /^(script|style|template|noscript|link|meta)$/.test(tag) || !shown(n)) return;
        var at = '';
        if (n.getAttribute('class')) at += ' class="' + esc(n.getAttribute('class')) + '"';
        if (/^[a-z][a-zA-Z-]{2,30}$/.test(n.id || '')) at += ' id="' + n.id + '"';
        if (n.getAttribute('type')) at += ' type="' + esc(n.getAttribute('type')) + '"';
        if (tag === 'a' && /^[\w./-]+\.html/.test(n.getAttribute('href') || '')) at += ' href="' + n.getAttribute('href').replace(/[?#].*$/, '') + '"';
        Array.prototype.forEach.call(n.attributes, function(x){ if (/^data-/.test(x.name)) at += ' ' + x.name; });
        put('<' + tag + at + '>');
        if (/^(br|hr|img|input|wbr|source)$/.test(tag)) return;
        if (!/^(svg|textarea|select|iframe|canvas|video)$/.test(tag)) Array.prototype.forEach.call(n.childNodes, walk);
        put('</' + tag + '>');
      })(top);
      return out;
    }
    var n = range.commonAncestorContainer, el = n.nodeType === 1 ? n : n.parentNode, best = '';
    for (; el && el !== document.body; el = el.parentNode) {
      try { best = draw(el, max); } catch (e){ if (e !== BIG) throw e; break; }
      if (el.localName === 'main') break;
    }
    if (best || !el || el === document.body) return best;
    // What's selected is itself too much: the start of it.
    var all = draw(el, 0), from = Math.max(0, all.indexOf('<selected>') - 500);
    return (from ? '…' : '') + all.slice(from, from + max) + '…';
  }
  // The heading it's under: the last one shown before it.
  function headingOf(range){
    var last = null;
    Array.prototype.forEach.call(document.querySelectorAll('main h1, main h2, main h3, main h4'), function(h){
      if (h.offsetHeight && range.comparePoint(h, 0) < 0 && !range.intersectsNode(h)) last = h;
    });
    if (!last) return '';
    // Its words on screen: not those only a screen reader gets, nor its icons'.
    var w = document.createTreeWalker(last, NodeFilter.SHOW_TEXT), n, out = [];
    while ((n = w.nextNode())) { var b = n.parentNode.getBoundingClientRect(); if (b.width > 2 && b.height > 2 && !n.parentNode.closest('svg') && getComputedStyle(n.parentNode).visibility !== 'hidden') out.push(n.nodeValue.trim()); }
    last = out.filter(Boolean).join(' ').replace(/\s+/g, ' ');
    return last.slice(0, 120);
  }
  // Pure: the page's own files, its scripts first (layouts/base.njk BOLD_PAGE: { input, scripts, css }).
  function sourceOf(p){
    if (!p || !p.input) return [];
    var js = (p.scripts || []).slice().sort(function(a, b){ return /^(pages|lists)\//.test(b) - /^(pages|lists)\//.test(a); }).map(function(f){ return 'src/assets/js/' + f; });
    return [p.input.replace(/^\.\//, '')].concat(js, p.css ? ['src/assets/css/pages/' + p.css.replace(/(\.css)?$/, '.css')] : []).slice(0, 12);
  }
  function deviceOf(){
    var ua = navigator.userAgent, b = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
    return window.innerWidth + ' × ' + window.innerHeight + ', ' + (document.documentElement.getAttribute('data-theme') || 'light') + ' theme, ' + b + (/Mobi|Android|iPhone|iPad/.test(ua) ? ' on a phone or tablet' : '');
  }
  // Where it is in the page's code, for Sofya to find: the nearest elements with an id or a class.
  function codeOf(node){
    var out = [];
    for (var el = node.nodeType === 1 ? node : node.parentNode; el && el !== document.body && out.length < 3; el = el.parentNode) {
      var c = String(el.getAttribute('class') || '').split(/\s+/).filter(function(x){ return /^[a-z][\w-]{1,40}$/i.test(x); })[0];
      // An id as written in the code, not one made from what's shown.
      if (c) out.unshift('.' + c);
      else if (/^[a-z][a-zA-Z]{2,30}$/.test(el.id || '')) out.unshift('#' + el.id);
    }
    return out.join(' ');
  }
  function may(){ return !!BOARD && BOLD.can('projects', 'edit') && BOLD.can('conversations', 'edit'); }

  function of(sel, range){
    var n = range.commonAncestorContainer, el = n.nodeType === 1 ? n : n.parentNode;
    if (!may() || !el || !el.closest || el.closest('dialog, textarea, input, [contenteditable="true"]')) return null;
    var quote = sel.toString().trim(), hidden = isPrivate(location.pathname);
    return { page: document.title.replace(/\s*[|·–—-]\s*BOLD(\.OS| Lab)?\s*$/i, '').trim() || 'BOLD.OS', file: fileOf(location.pathname), hidden: hidden,
      url: location.href, quote: quote.length > MAX_QUOTE ? quote.slice(0, MAX_QUOTE) + '…' : quote, code: codeOf(el), range: range.cloneRange() };
  }

  function open(about){
    var esc = BOLD.escapeHtml, sofya = esc(BOLD.agents.name('sofya')), d = document.createElement('dialog');
    var card = null, where = Object.assign({ source: sourceOf(window.BOLD_PAGE), device: deviceOf() }, about);
    // Without these it still goes.
    try { where.heading = headingOf(about.range); where.html = htmlOf(about.range, MAX_HTML); } catch (e){ console.error('[BOLD Change] reading the page around it failed', e); }
    if (about.hidden) where.page = about.file;   // its title may name someone
    d.className = 'confirm-dialog cr';
    d.innerHTML = '<h2>Ask ' + sofya + ' to change it</h2><blockquote class="cr-quote">' + esc(about.quote) + '</blockquote>' +
      '<label class="cr-with"><input type="checkbox"' + (about.hidden ? '' : ' checked') + '> Include this text and what’s around it: the lab reads it</label>' +
      '<details class="cr-sent"><summary>What ' + sofya + ' gets with it</summary><pre></pre></details>' +
      '<label class="slack-msg-label" data-draft-scope="change:' + esc(about.file) + '">What should change?<textarea class="slack-msg-text cr-text no-tags" rows="5" maxlength="' + MAX_TEXT + '"></textarea></label>' +
      '<p class="slack-msg-hint">' + sofya + ' changes how BOLD.OS works and looks. To change what a page says, edit it there.</p>' +
      '<p class="ag-act-err" role="alert" hidden></p>' +
      '<div class="confirm-actions"><button class="btn-box" type="button" data-no>Cancel</button><button class="btn-box is-primary" type="button" data-yes>Ask ' + sofya + '</button></div>';
    document.body.appendChild(d);
    var text = d.querySelector('textarea'), keep = d.querySelector('.cr-with input'), go = d.querySelector('[data-yes]'), err = d.querySelector('.ag-act-err'), busy = false;
    function sent(){ d.querySelector('.cr-sent pre').textContent = whereOf(where, keep.checked); }
    keep.addEventListener('change', sent); sent();
    function href(){ return 'project.html#id=' + encodeURIComponent(BOARD) + '&tab=work&card=' + encodeURIComponent(card.id); }
    function close(){ if (busy) return; d.close(); d.remove(); }
    function fail(html){ err.innerHTML = html; err.hidden = false; }
    function call(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name)(data); }
    function add(what, announce){
      var u = BOLD.getAuth().currentUser, email = String((u && u.email) || '').toLowerCase(), now = Date.now();
      var ref = firebase.firestore(BOLD.getApp()).collection('projectWorkspaces').doc(BOARD).collection('work').doc();
      return ref.set({ title: titleOf(what), notes: notesOf(what, where, keep.checked), kind: 'request', column: 'todo', assignees: [], assigneeEmails: [], links: [],
        announce: announce, by: { email: email, name: u.displayName || email }, at: now, updatedAt: now, updatedBy: email, movedAt: now }).then(function(){
        card = ref;
        // On the board now: what it says is changed there.
        text.disabled = keep.disabled = true;
      });
    }
    // Its conversation, then the build; tried again, it goes on from the card that's there.
    function start(){
      return call('commentConversation', { on: 'card/' + BOARD + '/' + card.id }).then(function(){
        return call('buildSession', { project: BOARD, card: card.id, action: 'start', model: 'sofya', effort: 'low' });
      }).catch(function(e){ if (!e || e.code !== 'functions/already-exists') throw e; });
    }
    function done(){
      d.innerHTML = '<h2>' + sofya + ' is starting</h2><p>It answers in the card’s conversation, in a few minutes. You can write to it there.</p>' +
        '<div class="confirm-actions"><button class="btn-box" type="button" data-no>Close</button><a class="btn-box is-primary" href="' + esc(href()) + '">Open the card</a></div>';
      d.querySelector('[data-no]').addEventListener('click', close);
      d.querySelector('a').addEventListener('click', function(){ setTimeout(close, 0); });
      d.querySelector('a').focus();
    }
    d.querySelector('[data-no]').addEventListener('click', close);
    d.addEventListener('cancel', function(e){ e.preventDefault(); close(); });
    go.addEventListener('click', function(){
      var what = text.value.trim();
      if (busy) return;
      err.hidden = true;
      if (!what) { fail('Say what should change.'); text.focus(); return; }
      var ask = card ? Promise.resolve({ skip: {} }) : BOLD.confirmAlways({ title: 'Ask ' + BOLD.agents.name('sofya') + ' to build it?', go: 'Ask ' + BOLD.agents.name('sofya'), effects: [
        'Add it to BOLD OS’s board as a feature request' + (keep.checked ? ', with the text you selected and what’s around it' : ''),
        { key: 'announce', text: 'Post it in #proj-bold-os on Slack, for everyone in the channel' },
        'Have ' + BOLD.agents.name('sofya') + ' build it in the card’s conversation, which everyone who sees Conversations can read and write in, and is kept for training',
        'Put what it makes on GitHub as a draft pull request, which anyone in the world can read'] });
      ask.then(function(ok){
        if (!ok) return;
        busy = true; go.disabled = true; go.textContent = 'Asking…';
        return (card ? Promise.resolve() : add(what, !(ok.skip && ok.skip.announce))).then(start).then(function(){ busy = false; done(); });
      }).catch(function(e){
        console.error('[BOLD Change] asking Sofya failed', e);
        busy = false; go.disabled = false; go.textContent = 'Try again';
        var why = e && /^functions\//.test(e.code || '') && e.code !== 'functions/internal' && e.message ? esc(e.message) : '';
        if (card) fail('It’s on the board, but ' + sofya + ' hasn’t started. ' + why + ' <a href="' + esc(href()) + '">Open the card</a>');
        else fail('Couldn’t add it to the board: try again.');
      });
    });
    text.addEventListener('input', function(){ if (!card) err.hidden = true; });
    d.showModal(); text.focus();
  }

  if (window.BoldSelect) BoldSelect.add('change', { label: 'Ask ' + BOLD.agents.name('sofya') + ' to change it', icon: ICON, order: 2, of: of, go: open });
  return { open: open, _titleOf: titleOf, _notesOf: notesOf, _sourceOf: sourceOf, _fileOf: fileOf, _isPrivate: isPrivate };
})();
