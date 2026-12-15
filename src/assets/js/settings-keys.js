// Settings › BOLD Agent: the lab's API keys for Sofya, Claude, GPT and Gemini, one each. All of it goes through the apiKeys
// function (functions/api-keys.js): a saved key never comes back, only its last four characters.
// BoldApiKeys.mount(el, { nameOf }) puts them in `el`, which Settings keeps through its redraws, so a key being typed
// isn't lost; show() redraws it (the roster's in).
window.BoldApiKeys = (function(){
  var esc = BOLD.escapeHtml;
  var PROVIDERS = [
    ['sofya', 'https://llm.bold-lab.ai/', 'sk-…'],
    ['claude', 'https://platform.claude.com/settings/keys', 'sk-ant-…'],
    ['gpt', 'https://platform.openai.com/api-keys', 'sk-…'],
    ['gemini', 'https://aistudio.google.com/apikey', 'AIza…'],
  ];
  // Named as BOLD's agents are (agents.js).
  function name(p){ return BOLD.agents ? BOLD.agents.name(p) : p; }
  function day(ms){ return new Date(ms || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  // Pure: the keys, from the list (data), what's open (state: { open: a provider, busy, error, note }) and who's who.
  function html(data, st, nameOf){
    if (!data) return '<p class="proj-msg">' + (st.error ? esc(st.error) : 'Loading&hellip;') + '</p>';
    var off = st.busy ? ' disabled' : '', error = st.error ? '<p class="ev-error" role="alert">' + esc(st.error) + '</p>' : '';
    return '<div class="event-form join-form"><fieldset class="md-group"><legend>API keys</legend>' +
      '<p class="proj-meta">Kept encrypted: once saved, nobody can read one here. Without one for Sofya or Claude, BOLD.OS uses the server’s own.</p>' +
      (data.ready ? '' : '<p class="st-error">The server isn’t set up to keep keys yet.</p>') +
      (st.note ? '<p class="ak-note" role="status">' + esc(st.note) + '</p>' : '') +
      '<ul class="ak-keys">' + PROVIDERS.map(function(p){
        var k = data.keys[p[0]], use = data.uses[p[0]];
        return '<li class="ak-key" data-key-of="' + p[0] + '"><div class="ak-line"><strong>' + esc(name(p[0])) + '</strong><span class="ak-state">' +
          (k ? '<code>••••' + esc(k.last4) + '</code> <span class="proj-meta">' + esc(nameOf(k.by)) + ', ' + esc(day(k.at)) + '</span>' : '<span class="proj-meta">No key</span>') +
          (use ? '<span class="proj-meta">' + esc(use) + '</span>' : '') + '</span>' +
          '<span class="ak-do"><button type="button" class="btn-text ak-open" data-open="' + p[0] + '" aria-label="' + (k ? 'Replace' : 'Add') + ' the ' + esc(name(p[0])) + ' key"' +
            (data.ready ? off : ' disabled title="The server isn’t set up to keep keys yet"') + '>' + (k ? 'Replace' : 'Add') + '</button>' +
          (k ? '<button type="button" class="btn-text danger ak-remove" data-provider="' + p[0] + '" aria-label="Remove the ' + esc(name(p[0])) + ' key"' + off + '>Remove</button>' : '') + '</span></div>' +
          (st.open === p[0] ? '<div class="ak-form" data-no-draft><label>' + esc(name(p[0])) + ' API key (<a href="' + p[1] + '" target="_blank" rel="noopener">make one</a>)' +
            '<input type="password" class="ak-secret" maxlength="400" autocomplete="off" spellcheck="false" placeholder="' + p[2] + '"></label>' + error +
            '<div class="event-form-actions"><button type="button" class="ev-save ak-save"' + off + '>' + (st.busy ? 'Saving…' : 'Save') + '</button><button type="button" class="ak-cancel"' + off + '>Cancel</button></div></div>' : '') + '</li>';
      }).join('') + '</ul>' + (st.open ? '' : error) + '</fieldset></div>';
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
      var i = el.querySelector('.ak-form input'), v = i.value.trim();
      if (!v) { i.focus(); return; }
      send({ action: 'set', provider: st.open, key: v }, name(st.open) + '’s key is saved.');
    }
    function remove(p){
      BOLD.confirmAlways({ title: 'Remove the ' + name(p) + ' key?', go: 'Remove', effects: ['Delete it from BOLD.OS. It still works elsewhere until it’s revoked on its provider’s site']
        .concat(p === 'sofya' || p === 'claude' ? ['BOLD.OS goes back to the server’s own ' + name(p) + ' key'] : []) })
        .then(function(ok){ if (ok) send({ action: 'remove', provider: p }, 'Removed.'); });
    }
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      if (t.classList.contains('ak-open')) { st.open = t.getAttribute('data-open'); st.error = st.note = ''; show(); focusForm(); }
      else if (t.classList.contains('ak-cancel')) { st.open = ''; st.error = ''; show(); }
      else if (t.classList.contains('ak-save')) save();
      else if (t.classList.contains('ak-remove')) remove(t.getAttribute('data-provider'));
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.closest('.ak-form')) { e.preventDefault(); if (!st.busy) save(); } });
    show();
    return { show: function(){ if (!loaded) load(); if (!st.open && !st.busy) show(); } };
  }
  return { mount: mount, html: html };
})();
