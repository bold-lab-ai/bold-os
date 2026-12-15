// Settings › BOLD Agent: where the lab's own models answer (functions/endpoints.js): Sofya's completions, and the embeddings
// that place things on Network. Each one's address, model and key, all through the modelEndpoints function: a saved
// key never comes back. BoldEndpoints.mount(el, { nameOf }) puts both in `el`, which Settings keeps through its redraws, as
// the API keys (settings-keys.js).
window.BoldEndpoints = (function(){
  var esc = BOLD.escapeHtml;
  // title, what it's for, what it's called in a sentence, what changing it does.
  var KINDS = {
    completions: { title: 'Sofya', what: 'The model behind Sofya everywhere: letters, answers, interviews and building. Any OpenAI-compatible chat completions endpoint.', name: 'Sofya’s endpoint',
      then: 'From then on, send it everything people ask Sofya, and what Sofya reads to answer: conversations, letters, and the code it builds' },
    embeddings: { title: 'Embeddings', what: 'The model that places things on <a href="network.html#graph">Network</a> by what they’re about. Any OpenAI-compatible embeddings endpoint.', name: 'the embedding endpoint',
      then: 'From the next run (each night, once started on Network), send it the words of everything open on BOLD.OS: projects, problems, conversations, guides and the rest' },
  };
  function day(ms){ return new Date(ms || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function originOf(u){ try { return new URL(String(u).trim()).origin; } catch (e){ return ''; } }
  function hostOf(u){ try { return new URL(String(u).trim()).host; } catch (e){ return ''; } }

  // Pure: one endpoint (kind), how it is (data), and what's open (st: { open, busy, error, note }).
  function html(kind, data, st, nameOf){
    var K = KINDS[kind];
    if (!data) return '<p class="proj-msg">' + (st.error ? esc(st.error) : 'Loading&hellip;') + '</p>';
    var off = st.busy ? ' disabled' : '', error = st.error ? '<p class="ev-error" role="alert">' + esc(st.error) + '</p>' : '';
    var key = data.last4 ? 'Key <code>••••' + esc(data.last4) + '</code>' : 'Sofya’s key, from API keys above';
    return '<div class="event-form join-form"><fieldset class="md-group"><legend>' + K.title + '</legend>' +
      '<p class="proj-meta">' + K.what + '</p>' +
      (st.note ? '<p class="ak-note" role="status">' + esc(st.note) + '</p>' : '') +
      '<ul class="ak-keys"><li class="ak-key"><div class="ak-line"><span class="ak-state"><strong>' + esc(data.model) + '</strong><br><code>' + esc(data.url) + '</code><br><span class="proj-meta">' + key +
        (data.custom ? ' · ' + esc(nameOf(data.by)) + ', ' + esc(day(data.at)) : '') + '</span></span>' +
        '<span class="ak-do"><button type="button" class="btn-text em-open" aria-label="Change ' + esc(K.name) + '"' + off + '>Change</button>' +
        (data.custom ? '<button type="button" class="btn-text em-reset" aria-label="Go back to the usual one for ' + esc(K.name) + '"' + off + '>Reset</button>' : '') + '</span></div>' +
      (st.open ? '<div class="ak-form" data-no-draft>' +
        '<label>Address<input type="url" class="em-url" maxlength="500" autocomplete="off" spellcheck="false" value="' + esc(data.url) + '"></label>' +
        '<label>Model<input type="text" class="em-model no-tags" maxlength="200" autocomplete="off" spellcheck="false" value="' + esc(data.model) + '"></label>' +
        '<label>API key<input type="password" class="em-key" maxlength="400" autocomplete="off" spellcheck="false" placeholder="' + (data.last4 ? 'Leave empty to keep ••••' + esc(data.last4) : 'Only for another server: Sofya’s is above') + '"' + (data.ready ? '' : ' disabled title="The server isn’t set up to keep keys yet"') + '></label>' + error +
        '<div class="event-form-actions"><button type="button" class="ev-save em-save"' + off + '>Test and save</button><button type="button" class="em-cancel"' + off + '>Cancel</button></div></div>' : '') +
      '</li></ul>' + (st.open ? '' : error) + '</fieldset></div>';
  }

  function mount(el, opts){
    var all = Object.keys(KINDS).map(function(k){ var d = document.createElement('div'); el.appendChild(d); return one(k, d, opts); });
    return { show: function(){ all.forEach(function(x){ x.show(); }); } };
  }
  function one(kind, el, opts){
    var data = null, st = { open: false, busy: false, error: '', note: '' }, loaded = false;
    var call = function(d){ return firebase.app().functions('europe-west2').httpsCallable('modelEndpoints', { timeout: 110000 })(Object.assign({ kind: kind }, d)).then(function(r){ return r.data; }); };
    function $(c){ return el.querySelector(c); }
    function show(){ el.innerHTML = html(kind, data, st, opts.nameOf); }
    function fail(err, fallback){ return err && err.message && err.code !== 'functions/internal' ? err.message : fallback; }
    function load(){
      loaded = true;
      call({ action: 'get' }).then(function(d){ data = d; show(); }, function(err){
        console.error('[BOLD Settings] loading an endpoint failed', kind, err && err.code); loaded = false; st.error = fail(err, 'Couldn’t load ' + KINDS[kind].name + ' — reload to try again.'); show();
      });
    }
    // What's typed stays while it's tested, and if it isn't saved.
    function send(d, done){
      st.busy = true; st.error = st.note = '';
      Array.prototype.forEach.call(el.querySelectorAll('button, input'), function(b){ b.disabled = true; });
      if ($('.em-save')) $('.em-save').textContent = 'Testing…';
      call(d).then(function(out){ data = out; st.busy = st.open = false; st.note = done; show(); }, function(err){
        console.error('[BOLD Settings] changing an endpoint failed', kind, err && err.code);
        st.busy = false; st.error = fail(err, 'Couldn’t save it — try again.'); show();
        if (st.open) { $('.em-url').value = d.url; $('.em-model').value = d.model; $('.em-key').value = d.key; }
      });
    }
    function save(){
      var d = { action: 'set', url: $('.em-url').value.trim(), model: $('.em-model').value.trim(), key: $('.em-key').value.trim() };
      var empty = !d.url ? '.em-url' : !d.model ? '.em-model' : '';
      if (empty) { $(empty).focus(); return; }
      var same = d.url === data.url && d.model === data.model;
      var out = originOf(d.url) !== data.own;
      BOLD.confirmAlways({ title: 'Change ' + KINDS[kind].name + '?', go: 'Test and save',
        effects: ['Send a test of a word or two to ' + (hostOf(d.url) || d.url) + ', and save only if it answers'].concat(same ? [] :
          [KINDS[kind].then]),
        warn: out ? 'This isn’t Sofya’s server: what’s sent may leave BOLD.' : 'What’s sent to Sofya’s server may be logged for training.' })
        .then(function(ok){ if (ok) send(d, 'It works, and it’s saved.'); });
    }
    function reset(){
      BOLD.confirmAlways({ title: 'Go back to Sofya’s server?', go: 'Reset', effects: ['Use Sofya’s server, its usual model and Sofya’s key again', 'Forget this address, model and key'] })
        .then(function(ok){ if (ok) send({ action: 'reset' }, 'Back to Sofya’s server.'); });
    }
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      if (t.classList.contains('em-open')) { st.open = true; st.error = st.note = ''; show(); $('.em-url').focus(); }
      else if (t.classList.contains('em-cancel')) { st.open = false; st.error = ''; show(); }
      else if (t.classList.contains('em-save')) save();
      else if (t.classList.contains('em-reset')) reset();
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.matches('.ak-form input')) { e.preventDefault(); if (!st.busy) save(); } });
    show();
    return { show: function(){ if (!loaded) load(); if (!st.open && !st.busy) show(); } };
  }
  return { mount: mount, html: html };
})();
