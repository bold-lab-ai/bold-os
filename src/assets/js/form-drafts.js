// Drafts: what someone types into a form is kept in this browser until it's sent, so going
// forward and back (or closing the tab, or a lost connection) doesn't lose it. Loaded on every
// page (base.njk), after bold.js.
//
// - Kept in localStorage under boldDraft:<uid or anon>:<page>, the page being its path, query
//   and hash (project.html#id=… is one project's page). Each field by fieldKey: its
//   data-draft-key, else its id, else its name or its place under the nearest ancestor with an
//   id; a field with none of these isn't kept.
// - Text, numbers, dates and selects; never passwords, files, search boxes, checkboxes or radios,
//   a field marked data-no-draft (or inside one), or one whose id or name says token or secret.
// - Put back as the field appears (pages draw forms as they go), only while it still holds what
//   it held before they typed (empty for a new form, the saved text for an edit), with an input
//   event so the page sees it; a note by the first one says so and offers Discard.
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
    else if (tag !== 'textarea' && tag !== 'select') return false;
    if (SECRET.test(el.id || '') || SECRET.test(el.getAttribute('name') || '')) return false;
    if (el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'searchbox') return false;
    if (el.closest && el.closest('[data-no-draft], .search-box, [role="search"]')) return false;
    return true;
  }

  function anchorOf(el){
    for (var p = el.parentElement; p; p = p.parentElement) if (stableId(p.id)) return p;
    return null;
  }

  function fieldKey(el){
    var k = el.getAttribute('data-draft-key');
    if (k) return 'k:' + k;
    if (stableId(el.id)) return '#' + el.id;
    var a = anchorOf(el);
    if (!a) return null;
    var name = el.getAttribute('name');
    if (name) return '#' + a.id + ' [name=' + name + ']';
    var all = Array.prototype.filter.call(a.querySelectorAll('input, textarea, select'), eligible);
    return '#' + a.id + ' ' + el.tagName.toLowerCase() + ':' + all.indexOf(el);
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
    var lastSend = 0, saveTimer = null, note = null;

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
      var els = root.matches && root.matches('input, textarea, select') ? [root] : root.querySelectorAll ? root.querySelectorAll('input, textarea, select') : [];
      Array.prototype.forEach.call(els, function(el){
        if (!eligible(el) || base.has(el)) return;
        base.set(el, el.value);
        var k = fieldKey(el);
        if (!k) return;
        // A tick later, so a page that fills an edit form just after drawing it has done so.
        setTimeout(function(){
          if (!el.isConnected || el.disabled || el.readOnly) return;
          var entry = draft.f[k], v = restoreValue(entry, el.value);
          if (v === null) return;
          base.set(el, entry.b || '');
          el.value = v;
          if (el.value !== v) return;   // a select without that option
          restored.add(el);
          touched.set(el, k);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          showNote(el);
        }, 0);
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
    window.addEventListener('hashchange', function(){ flush(); touched.clear(); load(); scan(document); });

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
      base = new WeakMap(); touched.clear();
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
