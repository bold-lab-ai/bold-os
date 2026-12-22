// text-library.html: BOLD-exec's reusable texts (job descriptions, key emails, descriptions of
// the lab, bios, acknowledgements), kept so they're easy to find and never reinvented. The text
// is copied exactly from where it comes from — pasted, a file (PDF, Word or text: its text is
// copied and the original kept with the entry, functions/text-library.js) or a link (its page's
// text, as-is; a page that can't be read says so and asks for the text) — and is shown to check
// before saving. The entries are written here under the rules (texts/{id}); who may see and
// change them is the Text library's row in Who can do what (BOLD-internal until it has one).
(function(){
  var esc = BOLD.escapeHtml;
  var main = document.getElementById('textLibrary');
  if (!main || !BOLD.getAuth()) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var fns = BOLD.getApp().functions('europe-west2');

  var TYPES = [['job', 'Job description'], ['email', 'Email'], ['lab', 'Lab description'], ['bio', 'Bio'], ['ack', 'Acknowledgement'], ['other', 'Other']];
  var TYPE = {}; TYPES.forEach(function(t){ TYPE[t[0]] = t[1]; });
  var FILE_EXT = ['pdf', 'docx', 'txt', 'md'];
  var MAX_TEXT = 200000, MAX_FILE = 5 * 1024 * 1024;

  var me = null, list = null, unsub = null, failed = false;
  var query = '', typeFilter = 'all';
  // A preview with its own copy of the data: its functions run without storage access
  // (docs/PREVIEWS.md), so an entry's original file can't be kept there. Its text still is.
  var isPreview = !!(window.BOLD_PREVIEW && window.BOLD_PREVIEW.db);
  var form = null, busy = false;   // form: { editing, way, title, type, tags, text, url, file: {name, reading}, fileObj, fetching, linkMsg, linkError }

  function call(name, data){ return fns.httpsCallable(name)(data); }
  function when(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function slug(s){ return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, ''); }
  function base64(file){
    return new Promise(function(res, rej){
      var r = new FileReader();
      r.onload = function(){ res(String(r.result).split(',')[1]); };
      r.onerror = function(){ rej(r.error); };
      r.readAsDataURL(file);
    });
  }
  function formError(msg){ var e = main.querySelector('#tlForm .ev-error'); if (e) { e.textContent = msg; e.hidden = false; } }

  function shown(){
    var q = query.toLowerCase();
    return (list || []).filter(function(x){
      if (typeFilter !== 'all' && x.type !== typeFilter) return false;
      if (!q) return true;
      return ((x.title || '') + ' ' + (x.tags || '') + ' ' + (x.text || '')).toLowerCase().indexOf(q) >= 0;
    }).sort(function(a, b){ return (b.updatedAt || 0) - (a.updatedAt || 0) || String(a.id).localeCompare(String(b.id)); });
  }

  function itemHtml(x){
    var can = BOLD.can('text-library', 'edit');
    var links = '';
    if (x.file && x.file.path) links += '<button type="button" class="btn-text tl-file" data-id="' + esc(x.id) + '">Original file: ' + esc(x.file.name) + '</button>';
    if (x.source) links += '<a class="btn-text" href="' + esc(x.source) + '" target="_blank" rel="noopener noreferrer">Where it came from</a>';
    var controls = can ? '<button type="button" class="btn-text tl-edit" data-id="' + esc(x.id) + '"' + (busy ? ' disabled' : '') + '>Edit</button>' +
      '<button type="button" class="btn-text danger tl-remove" data-id="' + esc(x.id) + '"' + (busy ? ' disabled' : '') + '>Remove</button>' : '';
    return '<article class="tl-item">' +
      '<div class="tl-head"><h3>' + esc(x.title) + '</h3><span class="tl-type">' + esc(TYPE[x.type] || 'Other') + '</span>' +
      (x.tags ? ' <span class="tl-tags">' + esc(x.tags) + '</span>' : '') + '</div>' +
      '<p class="tl-meta">Added by ' + esc(x.createdName || x.createdBy) + ' · ' + when(x.createdAt) +
      (x.updatedAt && x.updatedAt !== x.createdAt ? ' · updated by ' + esc(x.updatedName || x.updatedBy) + ' · ' + when(x.updatedAt) : '') + '</p>' +
      BOLD.copyBoxHtml(x.text) +
      (links ? '<div class="tl-links">' + links + '</div>' : '') +
      (controls ? '<div class="event-controls">' + controls + '</div>' : '') +
      '</article>';
  }

  function formHtml(x){
    var f = form, editing = !!f.editing;
    var wayBtns = editing ? '' : '<div class="guide-tabs" role="tablist" aria-label="Where its text comes from">' +
      [['paste', 'Paste it'], ['file', 'Drop a file'], ['link', 'From a link']].map(function(w){
        return '<button type="button" class="guide-tab tl-way" data-way="' + w[0] + '" role="tab" aria-selected="' + (f.way === w[0]) + '">' + w[1] + '</button>';
      }).join('') + '</div>';
    var wayBox = '';
    if (f.way === 'file' || editing) {
      wayBox = '<div class="tl-way">' +
        '<p>' + (editing ? 'A PDF, Word or text file, 5 MB or smaller, kept with the entry.' : 'A PDF, Word or text file, 5 MB or smaller: its text is copied as-is, and the original is kept with the entry.') + '</p>' +
        (isPreview ? '<p class="tl-note">In a preview the original file isn&rsquo;t kept &mdash; its text is still copied and saved here, and the file is kept on the live site.</p>' : '') +
        '<span class="tl-drop" id="tlDrop" role="button" tabindex="0">Drop it here, or choose it<input type="file" class="tl-file-input" accept=".pdf,.docx,.txt,.md" hidden></span>' +
        (f.file ? '<p class="tl-file-chosen">' + esc(f.file.name) + (f.file.reading ? ' — copying its text&hellip;' : ' — its text is in the box below.') + ' <button type="button" class="btn-text tl-file-clear">Remove it</button></p>' : '') +
        '</div>';
    } else if (f.way === 'link') {
      wayBox = '<div class="tl-way">' +
        '<p>The link is kept with the entry, and its page&rsquo;s text is copied as-is. A page the browser draws, as LinkedIn and X, can&rsquo;t be read: then paste the text.</p>' +
        '<div class="tl-link-row"><input type="url" class="tl-url no-emoji" spellcheck="false" placeholder="https://&hellip;" value="' + esc(f.url) + '">' +
        '<button type="button" class="btn-box tl-read"' + (f.fetching ? ' disabled' : '') + '>' + (f.fetching ? 'Reading&hellip;' : 'Read the page') + '</button></div>' +
        (f.linkMsg ? '<p class="tl-msg' + (f.linkError ? ' is-error' : '') + '">' + esc(f.linkMsg) + '</p>' : '') +
        '</div>';
    } else if (!editing) {
      wayBox = '<div class="tl-way"><p>Its text, exactly as it is. Check it in the box below before saving.</p></div>';
    }
    return '<div class="tl-form event-form" id="tlForm">' + wayBtns + wayBox +
      '<label>Title<input type="text" class="tl-title no-emoji" maxlength="120" value="' + esc(f.title) + '"></label>' +
      '<label>Type<select class="tl-type-sel">' + TYPES.map(function(t){ return '<option value="' + t[0] + '"' + (f.type === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
      '<label>Tags<input type="text" class="tl-tags no-emoji" maxlength="200" placeholder="Comma separated, such as jobs, phd" value="' + esc(f.tags) + '"></label>' +
      '<label>The text, as-is<textarea class="tl-textarea no-emoji no-tags" rows="10" maxlength="' + MAX_TEXT + '">' + esc(f.text) + '</textarea>' +
      '<span class="tl-note">Copied exactly from where it comes from: nothing summarised, added or left out. Check it is complete before saving.</span></label>' +
      (editing && x && x.source ? '<p class="tl-note">From: <a href="' + esc(x.source) + '" target="_blank" rel="noopener noreferrer">' + esc(x.source) + '</a></p>' : '') +
      (editing && x && x.file && x.file.path ? '<p class="tl-file-chosen">Original file: ' + esc(x.file.name) + ' <button type="button" class="btn-text tl-file-remove">Remove it</button></p>' : '') +
      '<p class="ev-error" hidden></p><div class="event-form-actions">' +
      '<button type="button" class="ev-save tl-save"' + (busy ? ' disabled' : '') + '>' + (editing ? 'Save' : 'Add it to the library') + '</button>' +
      '<button type="button" class="tl-cancel">Cancel</button></div></div>';
  }

  function drawRows(){
    var rows = main.querySelector('#tlRows'), count = main.querySelector('.tl-count');
    if (!rows) return;
    var rowsShown = shown();
    if (count) count.textContent = rowsShown.length + (rowsShown.length === 1 ? ' text' : ' texts');
    rows.innerHTML = rowsShown.length ? '<ul class="tl-list">' + rowsShown.map(itemHtml).join('') + '</ul>'
      : '<p class="proj-msg">' + (query || typeFilter !== 'all' ? 'No texts match.' : 'Nothing in the library yet.') + '</p>';
  }

  function wireForm(){
    var drop = main.querySelector('#tlDrop');
    if (!drop) return;
    var input = drop.querySelector('input[type=file]');
    drop.addEventListener('click', function(e){ if (e.target === input) return; input.click(); });
    drop.addEventListener('keydown', function(e){ if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', function(){ chooseFile(input.files && input.files[0]); input.value = ''; });
    ['dragenter', 'dragover'].forEach(function(ev){ drop.addEventListener(ev, function(e){ e.preventDefault(); drop.classList.add('is-drag'); }); });
    ['dragleave', 'drop'].forEach(function(ev){ drop.addEventListener(ev, function(e){ e.preventDefault(); drop.classList.remove('is-drag'); }); });
    drop.addEventListener('drop', function(e){ var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) chooseFile(f); });
  }

  function render(force){
    if (!me) return;
    if (failed) { main.innerHTML = '<p class="proj-msg">Couldn’t load the library. Reload the page to try again.</p>'; return; }
    if (list === null) { main.innerHTML = '<p class="proj-msg">Loading&hellip;</p>'; return; }
    if (BOLD.takeLinkAction('new') && !form) openForm(null);
    // Don't redraw over a form being filled in (a data change), but its own actions (a tab, a
    // file, a page read) do; either way the rows beneath it keep up.
    if (form && main.querySelector('#tlForm') && !force) { drawRows(); return; }
    var x = form && form.editing ? (list || []).filter(function(t){ return t.id === form.editing; })[0] : null;
    var can = BOLD.can('text-library', 'edit'), why = can ? '' : BOLD.cannotReason('text-library', 'edit');
    main.innerHTML =
      '<div class="tl-bar">' +
        '<input type="search" class="tl-search" placeholder="Search the texts, their titles and tags&hellip;" value="' + esc(query) + '">' +
        '<select class="tl-filter"><option value="all"' + (typeFilter === 'all' ? ' selected' : '') + '>All types</option>' +
        TYPES.map(function(t){ return '<option value="' + t[0] + '"' + (typeFilter === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select>' +
        '<span class="tl-count"></span>' +
        '<button type="button" class="tl-add" title="' + esc(why) + '"' + (can ? '' : ' disabled') + '>+ Add a text</button>' +
      '</div>' +
      (form ? formHtml(x) : '') +
      '<div id="tlRows"></div>';
    drawRows();
    wireForm();
  }

  function openForm(id){
    var x = id ? (list || []).filter(function(t){ return t.id === id; })[0] : null;
    if (id && !x) return;
    form = {
      editing: id || null, way: 'paste',
      title: x ? x.title : '', type: x && TYPE[x.type] ? x.type : 'job',
      tags: x ? (x.tags || '') : '', text: x ? (x.text || '') : '',
      url: x ? (x.source || '') : '', fetchedUrl: null, file: null, fileObj: null,
      fetching: false, linkMsg: '', linkError: false
    };
    render();
    var box = main.querySelector('#tlForm');
    if (box && box.scrollIntoView) box.scrollIntoView({ block: 'start' });
    var first = main.querySelector('.tl-title');
    if (first && !id) first.focus();
  }

  // The form's boxes into its state, before it's redrawn (a tab, a file, a page read).
  function collect(){
    var el = main.querySelector('#tlForm');
    if (!form || !el) return;
    var t = el.querySelector('.tl-title'), ty = el.querySelector('.tl-type-sel'), tg = el.querySelector('.tl-tags'), tx = el.querySelector('.tl-textarea'), u = el.querySelector('.tl-url');
    if (t) form.title = t.value;
    if (ty && TYPE[ty.value]) form.type = ty.value;
    if (tg) form.tags = tg.value;
    if (tx) form.text = tx.value;
    if (u) form.url = u.value;
  }

  function chooseFile(file){
    if (!form || !file) return;
    var ext = (String(file.name).match(/\.([A-Za-z0-9]+)$/) || [])[1] || '';
    if (FILE_EXT.indexOf(ext.toLowerCase()) < 0) { formError('Use a .pdf, .docx, .txt or .md file.'); return; }
    if (file.size > MAX_FILE) { formError('The file must be 5 MB or smaller.'); return; }
    collect();
    form.file = { name: file.name, reading: true };
    form.fileObj = file;
    form.linkMsg = ''; form.linkError = false;
    render(true);
    var done = function(text, err){
      form.file.reading = false;
      if (err) formError(err);
      else form.text = text;
      render(true);
      var ta = main.querySelector('.tl-textarea');
      if (ta && !err) ta.focus();
    };
    if (ext === 'txt' || ext === 'md') {
      file.text().then(function(t){ done(t); }, function(){ done(null, 'Couldn’t read the file. Try again.'); });
    } else {
      base64(file).then(function(b64){ return call('textFile', { action: 'extract', name: file.name, file: b64 }); })
        .then(function(r){ done(r.text); }, function(e){ done(null, (e && e.message) || 'Couldn’t read the file’s text. Paste the text instead.'); });
    }
  }

  function readPage(){
    if (!form || form.fetching) return;
    collect();
    var f = form;
    if (!/^https:\/\/\S+$/.test(f.url.trim())) { formError('Give a link that starts with https://.'); return; }
    f.fetching = true; f.fetchedUrl = null; f.linkMsg = ''; f.linkError = false;
    render(true);
    call('textFetch', { url: f.url.trim() }).then(function(r){
      f.url = r.url; f.text = r.text; f.fetching = false; f.fetchedUrl = r.url;
      f.linkMsg = 'Its text is copied in the box below — check it is complete.'; f.linkError = false;
      render(true);
      var ta = main.querySelector('.tl-textarea');
      if (ta) ta.focus();
    }).catch(function(e){
      f.fetching = false;
      f.linkMsg = (e && e.message) || 'Couldn’t read that page. Paste the text instead.';
      f.linkError = true;
      render(true);
      var u = main.querySelector('.tl-url');
      if (u) u.focus();
    });
  }

  function save(){
    if (busy || !form) return;
    collect();
    var f = form;
    var title = f.title.trim();
    if (!title) return formError('Give it a title.');
    var tags = f.tags.trim().replace(/\s*,\s*/g, ', ');
    if (tags.length > 200) return formError('Keep the tags under 200 characters.');
    var text = f.text;
    if (!text.trim()) return formError('Give it its text — the box is what’s saved.');
    if (text.length > MAX_TEXT) return formError('Keep the text under ' + MAX_TEXT + ' characters.');
    // Only a link that was read with "Read the page" (its text in the box) is kept as the entry's source.
    var source = f.way === 'link' && f.fetchedUrl && f.fetchedUrl === f.url.trim() ? f.fetchedUrl : '';
    var now = Date.now(), name = me.name || me.email, id = f.editing;
    busy = true; render();
    var done = function(){ busy = false; form = null; render(); };
    var after = function(savedId){
      if (f.fileObj && !isPreview) {
        base64(f.fileObj).then(function(b64){ return call('textFile', { action: 'upload', id: savedId, name: f.fileObj.name, file: b64 }); })
          .then(function(){ done(); }, function(e){
            console.error('[BOLD Lab] keeping the file failed', e);
            busy = false; form = null; render();
            window.alert('The text is saved, but its file couldn’t be kept — open it in Edit and drop the file again.');
          });
        return;
      }
      done();
    };
    var tryCreate = function(n){
      var newId = n === 0 ? slug(title) : slug(title) + '-' + n;
      return db.collection('texts').doc(newId).set({
        title: title, type: f.type, tags: tags, text: text, source: source,
        createdAt: now, createdBy: me.email, createdName: name,
        updatedAt: now, updatedBy: me.email, updatedName: name, changeNote: ''
      }).then(function(){ return newId; }, function(e){
        if (e && e.code === 6 && n < 49) return tryCreate(n + 1);
        throw e;
      });
    };
    var p = f.editing
      ? db.collection('texts').doc(f.editing).update({ title: title, type: f.type, tags: tags, text: text,
        updatedAt: now, updatedBy: me.email, updatedName: name, changeNote: '' }).then(function(){ return f.editing; })
      : tryCreate(0);
    p.then(after).catch(function(e){
      console.error('[BOLD Lab] saving the text failed', e);
      busy = false; render();
      formError(e && e.code === 'permission-denied' ? BOLD.cannotReason('text-library', 'edit') : 'Couldn’t save — try again.');
    });
  }

  function downloadFile(id){
    call('textFile', { action: 'link', id: id }).then(function(r){
      var a = document.createElement('a');
      a.href = r.url; a.download = r.name;
      document.body.appendChild(a); a.click(); a.remove();
    }).catch(function(e){ console.error('[BOLD Lab] the file link failed', e); window.alert('Couldn’t get the file — try again.'); });
  }

  function removeEntry(id){
    var x = (list || []).filter(function(t){ return t.id === id; })[0];
    if (!x) return;
    if (!window.confirm('Remove “' + x.title + '” from the library? It can’t be undone.')) return;
    busy = true; render();
    db.collection('texts').doc(id).delete()
      .catch(function(e){ console.error('[BOLD Lab] removing the text failed', e); window.alert('Couldn’t remove it — try again.'); })
      .then(function(){ busy = false; if (form && form.editing === id) form = null; render(); });
  }

  main.addEventListener('input', function(e){
    if (e.target.classList.contains('tl-search')) { query = e.target.value; drawRows(); }
  });
  main.addEventListener('change', function(e){
    if (e.target.classList.contains('tl-filter')) { typeFilter = e.target.value; drawRows(); }
    var el = main.querySelector('#tlForm');
    if (el && e.target.closest('#tlForm')) { var err = el.querySelector('.ev-error'); if (err) err.hidden = true; }
  });
  main.addEventListener('click', function(e){
    var t = e.target.closest('button, .tl-drop');
    if (!t) return;
    if (t.classList.contains('tl-add')) { openForm(null); return; }
    if (t.classList.contains('tl-way')) { collect(); form.way = t.getAttribute('data-way'); render(true); return; }
    if (t.classList.contains('tl-cancel')) { form = null; render(); return; }
    if (t.classList.contains('tl-save')) { save(); return; }
    if (t.classList.contains('tl-read')) { readPage(); return; }
    if (t.classList.contains('tl-file-clear')) { collect(); form.file = null; form.fileObj = null; render(true); return; }
    if (t.classList.contains('tl-file-remove') && form && form.editing) {
      call('textFile', { action: 'remove', id: form.editing }).then(function(){ render(true); })
        .catch(function(err){ console.error('[BOLD Lab] removing the file failed', err); formError('Couldn’t remove the file — try again.'); });
      return;
    }
    if (t.classList.contains('tl-file')) { downloadFile(t.getAttribute('data-id')); return; }
    if (t.classList.contains('tl-edit')) { openForm(t.getAttribute('data-id')); return; }
    if (t.classList.contains('tl-remove')) { removeEntry(t.getAttribute('data-id')); return; }
  });
  main.addEventListener('keydown', function(e){
    if (e.key === 'Enter' && e.target.closest('#tlForm') && e.target.tagName === 'INPUT') { e.preventDefault(); save(); }
  });

  // The + menu's link, chosen while already on the page.
  window.addEventListener('hashchange', function(){ render(); });
  BOLD.onAccess(function(){ render(); });
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
    form = null; list = null; failed = false; query = ''; typeFilter = 'all';
    me = user ? { email: (user.email || '').toLowerCase(), name: user.displayName || '' } : null;
    if (!user) { main.innerHTML = ''; return; }
    render();
    unsub = db.collection('texts').onSnapshot(function(snap){
      list = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      render();
    }, function(err){ console.error('[BOLD Lab] loading the text library failed', err); failed = true; render(); });
  });
})();
