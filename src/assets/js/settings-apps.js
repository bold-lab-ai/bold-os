// Settings › Apps: what Apps in the menu lists (bold.js appsNav), in its order: the built-in ones (registry-links.js),
// whose addresses PIs and admins change (settings/problemBank), then the ones they add, edit and remove
// (apps/{id}: { title, url, updatedBy, updatedAt }). BoldAppsList.mount(el, { db, me }) puts them in `el`, which
// Settings keeps through its redraws, and returns what stops it.
window.BoldAppsList = (function(){
  var esc = BOLD.escapeHtml;
  function safe(u){ try { var x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e){ return ''; } }

  function mount(el, opts){
    var col = opts.db.collection('apps'), urlsDoc = opts.db.collection('settings').doc('problemBank');
    var added = null, urls = null, open = null;   // open: an app's id, 'new', or null
    var BUILT_IN = BOLDRegistryLinks.builtIn, defaults = BOLDRegistryLinks.defaults;
    function apps(){
      return BUILT_IN.map(function(x){ return { id: x.key, title: x.title, url: urls[x.key] || defaults[x.key], builtIn: true }; }).concat(added);
    }
    function formHtml(x){
      return '<div class="ak-form" data-no-draft>' + (x.builtIn ? '' : '<label>Name<input type="text" class="al-title" maxlength="80" value="' + esc(x.title || '') + '"></label>') +
        '<label>Address<input type="url" class="al-url" maxlength="' + (x.builtIn ? 300 : 1000) + '" placeholder="https://…" spellcheck="false" value="' + esc(x.url || '') + '"></label>' +
        '<p class="ev-error" role="alert" hidden></p><div class="event-form-actions"><button type="button" class="ev-save al-save">' + (x.id ? 'Save' : 'Add') + '</button><button type="button" class="al-cancel">Cancel</button></div></div>';
    }
    function show(){
      el.innerHTML = '<div class="event-form join-form">' +
        (added === null || urls === null ? '<p class="proj-msg">Loading&hellip;</p>' :
          '<ul class="ak-keys">' + apps().map(function(x){
            return '<li class="ak-key"><div class="ak-line"><span class="ak-state"><strong>' + esc(x.title) + '</strong> <span class="proj-meta">' + esc((safe(x.url) && new URL(x.url).hostname) || '') + '</span></span>' +
              '<span class="ak-do"><button type="button" class="btn-text al-open" data-id="' + esc(x.id) + '" aria-label="Edit ' + esc(x.title) + '">Edit</button>' +
              (x.builtIn ? '' : '<button type="button" class="btn-text danger al-remove" data-id="' + esc(x.id) + '" aria-label="Remove ' + esc(x.title) + '">Remove</button>') + '</span></div>' +
              (open === x.id ? formHtml(x) : '') + '</li>';
          }).join('') + '</ul>' +
          (open === 'new' ? formHtml({}) : '<button type="button" class="btn-box al-open al-add" data-id="new">+ Add an app</button>')) + '</div>';
    }
    // Redrawn when the data changes, unless something's being typed.
    function refresh(){
      if (open && open !== 'new' && added && urls && !apps().some(function(x){ return x.id === open; })) open = null;
      if (!open || !el.querySelector('.ak-form')) show();
    }
    function error(text){
      var f = el.querySelector('.ak-form'), e = f && f.querySelector('.ev-error');
      if (e) { e.textContent = text; e.hidden = false; f.querySelector('.al-save').disabled = false; } else window.alert(text);
    }
    function save(){
      var f = el.querySelector('.ak-form'), name = f.querySelector('.al-title'), url = f.querySelector('.al-url').value.trim(), id = open, done;
      var fixed = !name, title = fixed ? '' : name.value.trim();
      if (!fixed && !title) { error('Give it a name.'); return; }
      url = fixed ? (/^https:\/\//.test(url) ? BOLDRegistryLinks.serviceUrl(url) : '') : safe(url);
      if (!url) { error('The address starts with https://'); return; }
      f.querySelector('.al-save').disabled = true;
      if (fixed) done = opts.db.runTransaction(function(tx){
        // All of their addresses, as firestore.rules asks, from what's saved now.
        return tx.get(urlsDoc).then(function(s){
          var d = { updatedAt: Date.now(), updatedBy: opts.me }, was = s.exists ? s.data() : {};
          BUILT_IN.forEach(function(x){ d[x.key] = x.key === id ? url : was[x.key] || defaults[x.key]; });
          tx.set(urlsDoc, d);
        });
      });
      else {
        var d = { title: title, url: url, updatedBy: opts.me, updatedAt: Date.now() };
        done = id === 'new' ? col.add(d) : col.doc(id).set(d);
      }
      done.then(function(){ open = null; show(); }, function(err){
        console.error('[BOLD Settings] saving an app failed', err); error('Couldn’t save it — try again.');
      });
    }
    function remove(id){
      var x = added.filter(function(a){ return a.id === id; })[0];
      BOLD.confirmAlways({ title: 'Remove ' + x.title + '?', go: 'Remove', effects: ['Take it off Apps, for everyone'] }).then(function(ok){
        if (ok) col.doc(id).delete().catch(function(err){ console.error('[BOLD Settings] removing an app failed', err); window.alert('Couldn’t remove it — try again.'); });
      });
    }
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      var id = t.getAttribute('data-id'), has = function(c){ return t.classList.contains(c); };
      if (has('al-open')) { open = id; show(); el.querySelector('.ak-form input').focus(); }
      else if (has('al-cancel')) { open = null; show(); }
      else if (has('al-save')) save();
      else if (has('al-remove')) remove(id);
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.closest('.ak-form input')) { e.preventDefault(); if (!el.querySelector('.al-save').disabled) save(); } });
    show();
    var stops = [
      col.onSnapshot(function(snap){
        added = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return String(a.title).localeCompare(String(b.title)); });
        refresh();
      }, function(err){ console.error('[BOLD Settings] loading the apps failed', err); added = []; refresh(); }),
      urlsDoc.onSnapshot(function(s){ urls = s.exists ? s.data() : {}; refresh(); }, function(err){ console.error('[BOLD Settings] loading the apps’ addresses failed', err); urls = {}; refresh(); }),
    ];
    return function(){ stops.forEach(function(x){ x(); }); };
  }
  return { mount: mount };
})();
