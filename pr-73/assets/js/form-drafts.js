// Drafts: what someone types into a form is kept in this browser until it's sent, so going
// forward and back (or closing the tab, or a lost connection) doesn't lose it. Loaded on every
// page (base.njk), after bold.js.
//
// - Kept in localStorage under boldDraft:<uid or anon>:<page>, the page being its path, query
//   and hash (project.html#id=… is one project's page), followed through pushState and
//   replaceState as well as hashchange (the board and project cards change it in place). Each
//   field by fieldKey: its data-draft-key, else its id with its tag and aria-label (one id,
//   fieldInput, is every field edited on project.html and problem.html); inside a form marked
//   data-draft-scope="<what it's for>" (one thread's reply, one card's editor), first that and its
//   name there (nameIn). A field with none of these isn't kept: by its place on the page, one
//   thread's reply box would be another's (PR #54).
// - Text, numbers and dates in inputs and textareas; never selects (some save the moment they
//   change), passwords, files, search boxes, checkboxes or radios, a field marked data-no-draft
//   (or inside one), or one whose id or name says token or secret.
// - Put back as the field appears (pages draw forms as they go), 300 ms later and only if the
//   page is still the one it appeared on, only while it still holds what it held before they
//   typed (empty for a new form, the saved text for an edit), with an input event (never
//   change, which some controls save on) so the page sees it; a note by the first one says so
//   and offers Discard.
// - Dropped once the form is sent: a field that leaves the page, or the page itself, within
//   30 seconds of a submit or a Save/Send/… click; a field the page empties after sending; a
//   form's reset; after 30 days; and every draft on sign-out (BOLD.signOut).
// - BOLD.clearDraft() drops this page's draft, for a page that knows it has sent it.
window.BoldDrafts = (function(){
  var PREFIX = 'boldDraft:';
  var MAX_AGE = 30 * 864e5, MAX_LEN = 100000, SENT_WINDOW = 30000;
  var TEXT_TYPES = ['', 'text', 'email', 'url', 'tel', 'number', 'date', 'datetime-local', 'time', 'month', 'week'];
  var SEND = /^\s*(save|submit|send|post|propose|register|add|create|publish|ask|request|reply|comment|apply|update|done|confirm)\b/i;
  var SECRET = /token|secret|password|passcode/i;

  // A stable id: not one made up at random or from a time (six or more digits in a row).
  function stableId(id){ return !!id && !/\d{6,}/.test(id); }

  function eligible(el){
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input') { if (TEXT_TYPES.indexOf((el.getAttribute('type') || '').toLowerCase()) < 0) return false; }
    else if (tag !== 'textarea') return false;
    if (SECRET.test(el.id || '') || SECRET.test(el.getAttribute('name') || '')) return false;
    if (el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'searchbox') return false;
    if (el.closest && el.closest('[data-no-draft], .search-box, [role="search"]')) return false;
    return true;
  }

  // Within a form: the field's name, else its data-key, else its id, else its own class (not the shared
  // ones), else its aria-label; else, if it's the form's only field without one, 'only'. Null if none
  // tells it apart.
  var SHARED = /^(md-field|no-tags|mono|lt-grow)$/;
  function ownName(f){
    var n = f.getAttribute('name') || '';
    if (n) return 'n:' + n;
    n = f.getAttribute('data-key') || '';
    if (n) return 'd:' + n;
    if (stableId(f.id)) return '#' + f.id;
    n = String(f.getAttribute('class') || '').split(/\s+/).filter(function(c){ return c && !SHARED.test(c); })[0];
    if (n) return 'c:' + n;
    n = f.getAttribute('aria-label') || '';
    return n ? 'a:' + n : '';
  }
  function nameIn(el, scope){
    var n = ownName(el);
    if (n) return n;
    var nameless = Array.prototype.filter.call(scope.querySelectorAll('input, textarea'), function(f){
      return eligible(f) && f.closest('[data-draft-scope]') === scope && !ownName(f);
    });
    return nameless.length === 1 && nameless[0] === el ? 'only' : null;
  }

  function fieldKey(el){
    var k = el.getAttribute('data-draft-key');
    if (k) return 'k:' + k;
    // A form drawn for one record (a thread's reply, a card's editor, a request's changes) says which,
    // data-draft-scope, and its fields are kept under it, ids included: a page can draw the same form,
    // with the same ids, for one record after another.
    var scope = el.closest && el.closest('[data-draft-scope]');
    var sk = scope && scope.getAttribute('data-draft-scope');
    if (sk) {
      var n = nameIn(el, scope);
      return n ? 's:' + sk + '|' + el.tagName.toLowerCase() + '|' + n : null;
    }
    if (stableId(el.id)) return '#' + el.id + '|' + el.tagName.toLowerCase() + '|' + (el.getAttribute('aria-label') || '');
    return null;
  }

  function pageKey(loc){ return loc.pathname + loc.search + loc.hash; }

  // The draft to put back into a field, or null: only while it still holds what it held before
  // they typed, and only if that differs from what they typed.
  function restoreValue(entry, current){
    if (!entry || typeof entry.v !== 'string') return null;
    if (current !== (entry.b || '') || current === entry.v) return null;
    return entry.v;
  }

  function fresh(draft, now){ return !!draft && draft.t && now - draft.t < MAX_AGE && draft.f && typeof draft.f === 'object'; }

  // In a browser only (the pure parts above are tested in Node).
  function start(){
    var uid = null, ready = false, draft = null, key = null;
    var base = new WeakMap(), touched = new Map(), restored = new WeakSet();
    var lastSend = 0, saveTimer = null, note = null, page = pageKey(location);

    function storageKey(){ return PREFIX + (uid || 'anon') + ':' + pageKey(location); }
    function load(){
      key = storageKey();
      try { draft = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e){ draft = null; }
      if (!fresh(draft, Date.now())) { draft = { t: Date.now(), f: {} }; try { localStorage.removeItem(key); } catch (e){} }
    }
    function write(){
      saveTimer = null;
      if (!draft) return;
      try {
        if (Object.keys(draft.f).length) { draft.t = Date.now(); localStorage.setItem(key, JSON.stringify(draft)); }
        else localStorage.removeItem(key);
      } catch (e){}
    }
    function soon(){ if (!saveTimer) saveTimer = setTimeout(write, 400); }
    function drop(k){ if (draft && draft.f[k]) { delete draft.f[k]; soon(); } }

    function scan(root){
      if (!ready) return;
      var els = root.matches && root.matches('input, textarea') ? [root] : root.querySelectorAll ? root.querySelectorAll('input, textarea') : [];
      var at = page;
      Array.prototype.forEach.call(els, function(el){
        if (!eligible(el) || base.has(el)) return;
        base.set(el, el.value);
        var k = fieldKey(el);
        if (!k) return;
        // A moment later, so a page that fills an edit form just after drawing it has done so; and
        // not if the page has moved on meanwhile (a card drawn, then its URL pushed).
        setTimeout(function(){
          if (at !== page || pageKey(location) !== page) return;
          if (!el.isConnected || el.disabled || el.readOnly || touched.has(el)) return;
          var entry = draft.f[k], v = restoreValue(entry, el.value);
          if (v === null) return;
          base.set(el, entry.b || '');
          el.value = v;
          restored.add(el);
          touched.set(el, k);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          showNote(el);
        }, 300);
      });
    }

    function showNote(el){
      if (note && note.isConnected) return;
      note = document.createElement('p');
      note.className = 'event-form-hint draft-note';
      note.setAttribute('aria-live', 'polite');
      note.innerHTML = 'Put back what you typed here before. <button type="button" class="btn-text">Discard</button>';
      note.querySelector('button').addEventListener('click', function(){
        touched.forEach(function(k, f){ if (restored.has(f) && f.isConnected) { f.value = base.get(f) || ''; f.dispatchEvent(new Event('input', { bubbles: true })); } });
        clear();
        note.remove();
      });
      var at = el.closest('.md-field, label') || el;
      if (at.parentElement && at.parentElement.classList.contains('mdf-wrap')) at = at.parentElement;
      at.insertAdjacentElement('beforebegin', note);
    }

    function record(el){
      if (!ready || !eligible(el)) return;
      var k = touched.get(el) || fieldKey(el);
      if (!k) return;
      if (!base.has(el)) base.set(el, el.defaultValue || '');
      touched.set(el, k);
      var v = String(el.value || '');
      if (v === (base.get(el) || '') || v.length > MAX_LEN) drop(k);
      else { draft.f[k] = { v: v, b: base.get(el) || '' }; soon(); }
    }

    // On leaving: a field the page emptied after sending is dropped, and if they've just sent
    // the form, what's left of it too.
    function flush(){
      if (!ready) return;
      var justSent = Date.now() - lastSend < SENT_WINDOW;
      touched.forEach(function(k, el){
        if (justSent || (el.isConnected && el.value === (base.get(el) || ''))) delete draft.f[k];
      });
      write();
    }

    function clear(){
      touched.clear();
      if (draft) draft.f = {};
      try { localStorage.removeItem(key || storageKey()); } catch (e){}
    }

    document.addEventListener('input', function(e){ record(e.target); }, true);
    document.addEventListener('change', function(e){ record(e.target); }, true);
    document.addEventListener('submit', function(){ lastSend = Date.now(); }, true);
    document.addEventListener('reset', function(e){
      touched.forEach(function(k, el){ if (e.target.contains(el)) { touched.delete(el); drop(k); } });
    }, true);
    document.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('button, input[type=submit]');
      if (b && (b.type === 'submit' || SEND.test(b.textContent || b.value || ''))) lastSend = Date.now();
    }, true);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'hidden') flush(); });
    // A new page without a reload (hashchange, pushState, replaceState, Back): its own draft.
    function moved(){
      var now = pageKey(location);
      if (now === page) return;
      flush();
      page = now; touched.clear(); base = new WeakMap(); restored = new WeakSet();
      if (note) { note.remove(); note = null; }
      if (ready) { load(); scan(document); }
    }
    ['pushState', 'replaceState'].forEach(function(m){
      var orig = history[m];
      if (typeof orig === 'function') history[m] = function(){ var r = orig.apply(this, arguments); moved(); return r; };
    });
    window.addEventListener('hashchange', moved);
    window.addEventListener('popstate', moved);

    // A field that leaves the page just after a send was sent with it.
    new MutationObserver(function(list){
      var gone = Date.now() - lastSend < SENT_WINDOW;
      list.forEach(function(m){
        Array.prototype.forEach.call(m.addedNodes, function(n){ if (n.nodeType === 1) scan(n); });
      });
      if (!gone) return;
      touched.forEach(function(k, el){ if (!el.isConnected) { touched.delete(el); drop(k); } });
    }).observe(document.documentElement, { childList: true, subtree: true });

    // Whose drafts these are is known once sign-in resolves; then put them back.
    function begin(u){
      var id = u && u.uid ? u.uid : null;
      if (ready && id === uid) return;
      if (ready) flush();
      uid = id; ready = true;
      base = new WeakMap(); touched.clear(); page = pageKey(location);
      load();
      scan(document);
    }
    if (window.BOLD && BOLD.onUser && BOLD.getAuth && BOLD.getAuth()) BOLD.onUser(begin);
    else begin(null);

    if (window.BOLD) {
      BOLD.clearDraft = clear;
      var signOut = BOLD.signOut;
      if (signOut) BOLD.signOut = function(){
        try { Object.keys(localStorage).forEach(function(k){ if (k.indexOf(PREFIX) === 0) localStorage.removeItem(k); }); } catch (e){}
        ready = false;
        return signOut.apply(this, arguments);
      };
    }
  }

  if (typeof document !== 'undefined' && typeof localStorage !== 'undefined') {
    try { localStorage.getItem(PREFIX); start(); } catch (e){}
  }

  return { fieldKey: fieldKey, eligible: eligible, restoreValue: restoreValue, pageKey: pageKey, fresh: fresh, stableId: stableId };
})();
