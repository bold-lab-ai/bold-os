// Settings › Apps: the apps added to Apps in the menu (apps/{id}: { title, url, updatedBy, updatedAt }; bold.js appsNav),
// which PIs and admins add, edit and remove. BoldAppsList.mount(el, { db, me }) puts them in `el`, which Settings keeps
// through its redraws, and returns what stops it.
window.BoldAppsList = (function(){
  var esc = BOLD.escapeHtml;
  function safe(u){ try { var x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e){ return ''; } }

  function mount(el, opts){
    var col = opts.db.collection('apps'), apps = null, open = null;   // open: an app's id, 'new', or null
    function formHtml(x){
      return '<div class="ak-form" data-no-draft><label>Name<input type="text" class="al-title" maxlength="80" value="' + esc(x.title || '') + '"></label>' +
        '<label>Address<input type="url" class="al-url" maxlength="1000" placeholder="https://…" spellcheck="false" value="' + esc(x.url || '') + '"></label>' +
        '<p class="ev-error" role="alert" hidden></p><div class="event-form-actions"><button type="button" class="ev-save al-save">' + (x.id ? 'Save' : 'Add') + '</button><button type="button" class="al-cancel">Cancel</button></div></div>';
    }
    function show(){
      el.innerHTML = '<div class="event-form join-form"><fieldset class="md-group"><legend>Other apps</legend>' +
        '<p class="proj-meta">In Apps in the menu, after the ones above.</p>' +
        (apps === null ? '<p class="proj-msg">Loading&hellip;</p>' :
          (apps.length ? '<ul class="ak-keys">' + apps.map(function(x){
            return '<li class="ak-key"><div class="ak-line"><span class="ak-state"><strong>' + esc(x.title) + '</strong> <span class="proj-meta">' + esc((safe(x.url) && new URL(x.url).hostname) || '') + '</span></span>' +
              '<span class="ak-do"><button type="button" class="btn-text al-open" data-id="' + esc(x.id) + '" aria-label="Edit ' + esc(x.title) + '">Edit</button>' +
              '<button type="button" class="btn-text danger al-remove" data-id="' + esc(x.id) + '" aria-label="Remove ' + esc(x.title) + '">Remove</button></span></div>' +
              (open === x.id ? formHtml(x) : '') + '</li>';
          }).join('') + '</ul>' : '') +
          (open === 'new' ? formHtml({}) : '<button type="button" class="btn-box al-open al-add" data-id="new">+ Add an app</button>')) +
        '</fieldset></div>';
    }
    function error(text){
      var f = el.querySelector('.ak-form'), e = f && f.querySelector('.ev-error');
      if (e) { e.textContent = text; e.hidden = false; f.querySelector('.al-save').disabled = false; } else window.alert(text);
    }
    function save(){
      var f = el.querySelector('.ak-form'), title = f.querySelector('.al-title').value.trim(), url = safe(f.querySelector('.al-url').value.trim()), id = open;
      if (!title || !url) { error(!title ? 'Give it a name.' : 'The address starts with https://'); return; }
      f.querySelector('.al-save').disabled = true;
      var d = { title: title, url: url, updatedBy: opts.me, updatedAt: Date.now() };
      (id === 'new' ? col.add(d) : col.doc(id).set(d)).then(function(){ open = null; show(); }, function(err){
        console.error('[BOLD Settings] saving an app failed', err); error('Couldn’t save it — try again.');
      });
    }
    function remove(id){
      var x = apps.filter(function(a){ return a.id === id; })[0];
      BOLD.confirmAlways({ title: 'Remove ' + x.title + '?', go: 'Remove', effects: ['Take it off Apps, for everyone'] }).then(function(ok){
        if (ok) col.doc(id).delete().catch(function(err){ console.error('[BOLD Settings] removing an app failed', err); window.alert('Couldn’t remove it — try again.'); });
      });
    }
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      var id = t.getAttribute('data-id'), has = function(c){ return t.classList.contains(c); };
      if (has('al-open')) { open = id; show(); el.querySelector('.al-title').focus(); }
      else if (has('al-cancel')) { open = null; show(); }
      else if (has('al-save')) save();
      else if (has('al-remove')) remove(id);
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter' && e.target.closest('.ak-form input')) { e.preventDefault(); if (!el.querySelector('.al-save').disabled) save(); } });
    // Saved by itself: what's typed here isn't a change to the settings form it sits in.
    el.addEventListener('input', function(e){ e.stopPropagation(); });
    show();
    return col.onSnapshot(function(snap){
      apps = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return String(a.title).localeCompare(String(b.title)); });
      if (open && open !== 'new' && !apps.some(function(x){ return x.id === open; })) open = null;
      if (!el.querySelector('.ak-form') || !open) show();
    }, function(err){ console.error('[BOLD Settings] loading the apps failed', err); apps = []; show(); });
  }
  return { mount: mount };
})();
