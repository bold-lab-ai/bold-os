// Settings › API keys (settings.html#api-keys): the lab's keys for Claude, GPT and Gemini, a set of three for each
// thing they're for. All of it goes through the apiKeys function (functions/api-keys.js): a saved key never comes back,
// only its last four characters. BoldApiKeys.mount(el, { nameOf }) puts the tab in `el`, which Settings keeps
// through its redraws, so a key being typed isn't lost; show() redraws it (the roster's in).
window.BoldApiKeys = (function(){
  var esc = BOLD.escapeHtml;
  var PROVIDERS = [
    ['claude', 'Claude', 'https://platform.claude.com/settings/keys', 'sk-ant-…'],
    ['gpt', 'GPT', 'https://platform.openai.com/api-keys', 'sk-…'],
    ['gemini', 'Gemini', 'https://aistudio.google.com/apikey', 'AIza…'],
  ];
  function name(p){ return PROVIDERS.filter(function(x){ return x[0] === p; })[0][1]; }
  function day(ms){ return new Date(ms || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  // Pure: the tab, from the list (data), what's open (state: { open, busy, error, note }) and who's who. open: 'scope/provider'
  // (a key), 'rename/scope' or 'new'.
  function html(data, st, nameOf){
    if (!data) return '<p class="proj-msg">' + (st.error ? esc(st.error) : 'Loading&hellip;') + '</p>';
    var off = st.busy ? ' disabled' : '';
    var actions = function(go){
      return (st.error ? '<p class="ev-error" role="alert">' + esc(st.error) + '</p>' : '') +
        '<div class="event-form-actions"><button type="button" class="ev-save ak-save"' + off + '>' + (st.busy ? 'Saving…' : go) + '</button><button type="button" class="ak-cancel"' + off + '>Cancel</button></div>';
    };
    var titleForm = function(value, go){
      return '<div class="ak-form" data-no-draft><label>What they’re for<input type="text" class="ak-title" maxlength="60" value="' + esc(value) + '" placeholder="e.g. Reading group"></label>' + actions(go) + '</div>';
    };
    var keyRow = function(s, p){
      var id = s.id + '/' + p[0], k = s.keys[p[0]], use = (s.uses || {})[p[0]];
      return '<li class="ak-key" data-key-of="' + esc(id) + '"><div class="ak-line"><strong>' + p[1] + '</strong><span class="ak-state">' +
        (k ? '<code>••••' + esc(k.last4) + '</code> <span class="proj-meta">' + esc(nameOf(k.by)) + ', ' + esc(day(k.at)) + '</span>' : '<span class="proj-meta">No key</span>') +
        (use ? '<span class="proj-meta">' + esc(use) + '</span>' : '') + '</span>' +
        '<span class="ak-do"><button type="button" class="btn-text ak-open" data-open="' + esc(id) + '" aria-label="' + (k ? 'Replace' : 'Add') + ' the ' + p[1] + ' key for ' + esc(s.title) + '"' +
          (data.ready ? off : ' disabled title="The server isn’t set up to keep keys yet"') + '>' + (k ? 'Replace' : 'Add') + '</button>' +
        (k ? '<button type="button" class="btn-text danger ak-remove" data-scope="' + esc(s.id) + '" data-provider="' + p[0] + '" aria-label="Remove the ' + p[1] + ' key for ' + esc(s.title) + '"' + off + '>Remove</button>' : '') + '</span></div>' +
        (st.open === id ? '<div class="ak-form" data-no-draft><label>' + p[1] + ' API key (<a href="' + p[2] + '" target="_blank" rel="noopener">make one</a>)' +
          '<input type="password" class="ak-secret" maxlength="400" autocomplete="off" spellcheck="false" placeholder="' + p[3] + '"></label>' + actions('Save') + '</div>' : '') + '</li>';
    };
    return '<div class="event-form join-form"><p class="proj-meta">The lab’s keys, a set for each thing they’re for. Kept encrypted; once saved, nobody can read one here. Where BOLD.OS needs a Claude key and there’s none, it uses the server’s own.</p>' +
      (data.ready ? '' : '<p class="st-error">The server isn’t set up to keep keys yet.</p>') +
      (st.note ? '<p class="ak-note" role="status">' + esc(st.note) + '</p>' : '') +
      data.scopes.map(function(s){
        return '<fieldset class="md-group"><legend>' + esc(s.title) + '</legend>' +
          (st.open === 'rename/' + s.id ? titleForm(s.title, 'Save') : '<div class="event-controls">' +
            '<button type="button" class="btn-text ak-open" data-open="rename/' + esc(s.id) + '"' + off + '>Rename</button>' +
            '<button type="button" class="btn-text danger ak-drop" data-scope="' + esc(s.id) + '"' + (s.fixed ? ' disabled title="BOLD.OS itself uses these"' : off) + '>Remove</button></div>') +
          '<ul class="ak-keys">' + PROVIDERS.map(function(p){ return keyRow(s, p); }).join('') + '</ul></fieldset>';
      }).join('') +
      (st.open === 'new' ? titleForm('', 'Add') : '<button type="button" class="btn-box ak-open" data-open="new"' + off + '>+ Add keys for something else</button>') +
      (st.error && !st.open ? '<p class="ev-error" role="alert">' + esc(st.error) + '</p>' : '') + '</div>';
  }

  function mount(el, opts){
    var data = null, st = { open: '', busy: false, error: '', note: '' }, loaded = false;
    var nameOf = opts.nameOf;
    var call = function(d){ return firebase.app().functions('europe-west2').httpsCallable('apiKeys')(d).then(function(r){ return r.data; }); };
    function show(){ el.innerHTML = html(data, st, nameOf); }
    function focusForm(){ var i = el.querySelector('.ak-form input'); if (i) i.focus(); }
    function fail(err, fallback){ return err && err.message && err.code !== 'functions/internal' ? err.message : fallback; }
    function load(){
      loaded = true;
      call({ action: 'list' }).then(function(d){ data = d; show(); }, function(err){
        console.error('[BOLD Settings] loading the API keys failed', err && err.code); loaded = false; st.error = fail(err, 'Couldn’t load the API keys — reload to try again.'); show();
      });
    }
    // What's typed stays in the box while it's saved, and if it fails.
    function send(d, note){
      var input = el.querySelector('.ak-form input');
      st.busy = true; st.error = ''; st.note = '';
      Array.prototype.forEach.call(el.querySelectorAll('button, input'), function(b){ b.disabled = true; });
      var b = el.querySelector('.ak-save'); if (b) b.textContent = 'Saving…';
      call(d).then(function(out){
        data = out; st.busy = false; st.open = '';
        st.note = note + (out.checked === 'unknown' ? ' Its provider couldn’t be asked whether it works.' : '');
        show();
      }, function(err){
        console.error('[BOLD Settings] changing the API keys failed', err && err.code);
        st.busy = false; st.error = fail(err, 'Couldn’t save it — try again.'); show();
        var again = el.querySelector('.ak-form input'); if (again && input) { again.value = input.value; again.focus(); }
      });
    }
    function save(){
      var i = el.querySelector('.ak-form input'), v = i.value.trim(), at = st.open.split('/');
      if (!v) { i.focus(); return; }
      if (st.open === 'new') send({ action: 'addScope', title: v }, 'Added: give it its keys.');
      else if (at[0] === 'rename') send({ action: 'renameScope', scope: at[1], title: v }, 'Renamed.');
      else send({ action: 'set', scope: at[0], provider: at[1], key: v }, name(at[1]) + '’s key is saved.');
    }
    var scope = function(id){ return data.scopes.filter(function(s){ return s.id === id; })[0]; };
    function remove(id, p){
      var s = scope(id), use = (s.uses || {})[p];
      BOLD.confirmAlways({ title: 'Remove the ' + name(p) + ' key for ' + s.title + '?', go: 'Remove', effects: ['Delete it from BOLD.OS. It still works elsewhere until it’s revoked on its provider’s site']
        .concat(use ? [p === 'claude' ? 'BOLD.OS goes back to the server’s own key for this' : 'BOLD.OS can’t do this without it: ' + use] : []) })
        .then(function(ok){ if (ok) send({ action: 'remove', scope: id, provider: p }, 'Removed.'); });
    }
    function drop(id){
      var s = scope(id), n = Object.keys(s.keys).length;
      BOLD.confirmAlways({ title: 'Remove ' + s.title + '?', go: 'Remove', effects: ['Delete it' + (n ? ' and its ' + (n === 1 ? 'key' : n + ' keys') : '') + ' from BOLD.OS. This can’t be undone'] })
        .then(function(ok){ if (ok) send({ action: 'removeScope', scope: id }, 'Removed.'); });
    }
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      if (t.classList.contains('ak-open')) { st.open = t.getAttribute('data-open'); st.error = st.note = ''; show(); focusForm(); }
      else if (t.classList.contains('ak-cancel')) { st.open = ''; st.error = ''; show(); }
      else if (t.classList.contains('ak-save')) save();
      else if (t.classList.contains('ak-remove')) remove(t.getAttribute('data-scope'), t.getAttribute('data-provider'));
      else if (t.classList.contains('ak-drop')) drop(t.getAttribute('data-scope'));
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.closest('.ak-form')) { e.preventDefault(); if (!st.busy) save(); } });
    show();
    return { show: function(){ if (!loaded) load(); if (!st.open && !st.busy) show(); } };
  }
  return { mount: mount, html: html };
})();
