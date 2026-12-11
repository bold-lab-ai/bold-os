// resources.html: links to what the lab uses outside BOLD.OS (externalLinks/{id}: { title, url, text, group, updatedBy,
// updatedAt }), under their groups. The Problem Bank comes first: its page, and its services' addresses from
// Settings › Problem Bank (registry-links.js). Whoever sees the Service desk reads it; PIs and admins add, edit and remove
// links (firestore.rules).
(function(){
  var main = document.getElementById('resources');
  if (!main || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, NO = 'Only PIs and admins change these links.', BANK = 'Problem Bank';
  var me = null, full = false, links = null, bank = null, form = null, unsub = null, seq = 0;   // form: a link's id, 'new', or null
  var col = function(){ return firebase.firestore(BOLD.getApp()).collection('externalLinks'); };
  function safe(u){ try { var x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e){ return ''; } }

  // The Problem Bank's own rows.
  function bankRows(){
    var b = bank || BOLDRegistryLinks.defaults;
    var rows = [{ title: 'Problem Bank', url: 'problems.html', text: 'The lab’s open problems, on BOLD.OS.' }];
    if (BOLD.can('problem-bank', 'view')) [['AutoKaggle', b.autokaggleUrl], ['AutoKaggle Lite', b.autokaggleLiteUrl]].forEach(function(x){
      var u = BOLDRegistryLinks.serviceUrl(x[1]);
      if (u) rows.push({ title: x[0], url: u, text: 'A service of the Problem Bank.' });
    });
    return rows;
  }
  function formHtml(x){
    x = x || {};
    var groups = (links || []).map(function(l){ return l.group; }).filter(function(g, i, a){ return g && g !== BANK && a.indexOf(g) === i; }).concat(BANK);
    return '<div class="event-form rs-form" data-draft-scope="rs:' + esc(x.id || 'new') + '"><p class="event-form-head">' + (x.id ? 'Edit the link' : 'Add a link') + '</p>' +
      '<label>Name<input type="text" class="rs-title" maxlength="80" value="' + esc(x.title || '') + '"></label>' +
      '<label>Address<input type="url" class="rs-url" maxlength="1000" placeholder="https://…" value="' + esc(x.url || '') + '"></label>' +
      '<label>What it is (optional)<input type="text" class="rs-text" maxlength="300" value="' + esc(x.text || '') + '"></label>' +
      '<label>Group (optional)<input type="text" class="rs-group" maxlength="60" list="rsGroups" value="' + esc(x.group || '') + '"></label>' +
      '<datalist id="rsGroups">' + groups.map(function(g){ return '<option value="' + esc(g) + '">'; }).join('') + '</datalist>' + BOLD.linkNote() +
      '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save rs-save">' + (x.id ? 'Save' : 'Add') + '</button><button type="button" class="rs-cancel">Cancel</button></div></div>';
  }
  function rowHtml(x){
    if (x.id && form === x.id) return '<li>' + formHtml(x) + '</li>';
    var here = !x.id && /^[a-z-]+\.html$/.test(x.url), href = here ? x.url : safe(x.url), off = full ? '' : ' disabled title="' + esc(NO) + '"';
    return '<li><div class="proj-main">' + (href ? '<a class="proj-title" href="' + esc(href) + '"' + (here ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' + esc(x.title) + '</a>' : '<span class="proj-title">' + esc(x.title) + '</span>') +
      (href && !here ? '<span class="proj-meta">' + esc(new URL(href).hostname) + '</span>' : '') +
      (x.text ? '<p class="proj-abstract">' + esc(x.text) + '</p>' : '') + '</div>' +
      (x.id ? '<div class="event-controls"><button type="button" class="btn-text rs-edit" data-id="' + esc(x.id) + '" aria-label="Edit ' + esc(x.title) + '"' + off + '>Edit</button>' +
        '<button type="button" class="btn-text danger rs-remove" data-id="' + esc(x.id) + '" aria-label="Remove ' + esc(x.title) + '"' + off + '>Remove</button></div>' : '') + '</li>';
  }
  function render(){
    if (links === null) { main.innerHTML = '<p class="proj-msg">Loading&hellip;</p>'; return; }
    var by = {};
    links.forEach(function(l){ var g = String(l.group || '').trim() || 'Other'; (by[g] = by[g] || []).push(l); });
    var own = bankRows().concat(by[BANK] || []);
    delete by[BANK];
    var names = Object.keys(by).sort(function(a, b){ return (a === 'Other') - (b === 'Other') || a.localeCompare(b); });
    var section = function(g, rows){ return '<section class="rs-group"><h2>' + esc(g) + '</h2><ul class="proj-list">' + rows.map(rowHtml).join('') + '</ul></section>'; };
    main.innerHTML = '<div class="actions"><span></span><button type="button" class="btn btn-primary rs-add"' + (full ? '' : ' disabled title="' + esc(NO) + '"') + '>+ Add a link</button></div>' +
      (form === 'new' ? formHtml(null) : '') + section(BANK, own) + names.map(function(g){ return section(g, by[g]); }).join('');
  }
  function save(){
    var f = main.querySelector('.rs-form'), err = f.querySelector('.ev-error'), v = function(c){ return f.querySelector(c).value.trim(); };
    var d = { title: v('.rs-title'), url: safe(v('.rs-url')), text: v('.rs-text'), group: v('.rs-group'), updatedBy: me, updatedAt: Date.now() };
    var bad = !d.title ? 'Give it a name.' : !d.url ? 'The address starts with https://' : '';
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    var b = f.querySelector('.rs-save'); b.disabled = true;
    (form === 'new' ? col().add(d) : col().doc(form).set(d)).then(function(){ form = null; render(); }, function(e){
      console.error('[BOLD Lab] saving a link failed', e);
      b.disabled = false; err.textContent = 'Couldn’t save it — try again.'; err.hidden = false;
    });
  }
  main.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    var id = t.getAttribute('data-id'), has = function(c){ return t.classList.contains(c); };
    if (has('rs-add') || has('rs-edit')) { form = id || 'new'; render(); var i = main.querySelector('.rs-title'); if (i) i.focus(); }
    else if (has('rs-cancel')) { form = null; render(); }
    else if (has('rs-save')) save();
    else if (has('rs-remove')) {
      var x = links.filter(function(l){ return l.id === id; })[0];
      BOLD.confirmAlways({ title: 'Remove ' + x.title + '?', go: 'Remove', effects: ['Take the link off this page, for everyone'] }).then(function(ok){
        if (ok) col().doc(id).delete().catch(function(err){ console.error('[BOLD Lab] removing a link failed', err); alert('Couldn’t remove it — try again.'); });
      });
    }
  });
  BOLD.onAccess(function(a){
    full = !!(a && a.fullWrite && !a.viewAs);
    if (!full) form = null;
    if (me && links !== null && !main.querySelector('.rs-form')) render();
  });
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
    me = user ? String(user.email || '').toLowerCase() : null;
    links = null; bank = null; form = null;
    var mine = ++seq;
    if (!user) return;
    render();
    BOLDRegistryLinks.loadServiceUrls().then(function(x){ if (mine !== seq) return; bank = x; if (!form) render(); }, function(err){ console.error('[BOLD Lab] loading the Problem Bank’s services failed', err); });
    unsub = col().onSnapshot(function(snap){
      links = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return String(a.title).localeCompare(String(b.title)); });
      if (form && form !== 'new' && !links.some(function(l){ return l.id === form; })) form = null;
      if (!main.querySelector('.rs-form') || !form) render();
    }, function(err){
      if (!BOLD.getAuth().currentUser) return;
      console.error('[BOLD Lab] loading the links failed', err); links = []; render();
    });
  });
})();
