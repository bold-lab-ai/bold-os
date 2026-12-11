// apps.html: the apps the lab uses (apps/{id}: { title, url, text, group, updatedBy, updatedAt }), laid out as Projects: a tab
// for each group. The Problem Bank's come first: its page, and its services' addresses from Settings › Problem Bank
// (registry-links.js). Whoever sees the Service desk reads it; PIs and admins add, edit and remove apps (firestore.rules).
(function(){
  var main = document.getElementById('apps');
  if (!main || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, NO = 'Only PIs and admins change the apps.', BANK = 'Problem Bank', OTHER = 'Other';
  var list = document.getElementById('appList'), msg = document.getElementById('appMsg'), slot = document.getElementById('appNew'), tabs = document.getElementById('appTabs');
  var search = document.getElementById('appSearch'), add = main.querySelector('.app-add');
  var me = null, full = false, links = null, bank = null, form = null, unsub = null, seq = 0, tab = '', q = '';   // form: an app's id, 'new', or null; tab: a group, or '' for all
  var col = function(){ return firebase.firestore(BOLD.getApp()).collection('apps'); };
  function safe(u){ try { var x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e){ return ''; } }

  // The Problem Bank's own rows.
  function bankRows(){
    var b = bank || BOLDRegistryLinks.defaults;
    var rows = [{ title: 'Problem Bank', url: 'problems.html', text: 'The lab’s open problems.' }];
    if (BOLD.can('problem-bank', 'view')) [['AutoKaggle', b.autokaggleUrl], ['AutoKaggle Lite', b.autokaggleLiteUrl]].forEach(function(x){
      var u = BOLDRegistryLinks.serviceUrl(x[1]);
      if (u) rows.push({ title: x[0], url: u, text: 'A service of the Problem Bank.' });
    });
    return rows;
  }
  function formHtml(x){
    x = x || {};
    var groups = (links || []).map(function(l){ return l.group; }).filter(function(g, i, a){ return g && g !== BANK && a.indexOf(g) === i; }).concat(BANK);
    return '<div class="event-form app-form" data-draft-scope="app:' + esc(x.id || 'new') + '"><p class="event-form-head">' + (x.id ? 'Edit ' + esc(x.title) : 'Add an app') + '</p>' +
      '<label>Name<input type="text" class="app-title" maxlength="80" value="' + esc(x.title || '') + '"></label>' +
      '<label>Address<input type="url" class="app-url" maxlength="1000" placeholder="https://…" value="' + esc(x.url || '') + '"></label>' +
      '<label>What it is (optional)<input type="text" class="app-text" maxlength="300" value="' + esc(x.text || '') + '"></label>' +
      '<label>Group (optional)<input type="text" class="app-group" maxlength="60" list="appGroups" value="' + esc(x.group || '') + '"></label>' +
      '<datalist id="appGroups">' + groups.map(function(g){ return '<option value="' + esc(g) + '">'; }).join('') + '</datalist>' + BOLD.linkNote() +
      '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save app-save">' + (x.id ? 'Save' : 'Add') + '</button><button type="button" class="app-cancel">Cancel</button></div></div>';
  }
  function rowHtml(x){
    if (x.id && form === x.id) return '<li class="app-editing">' + formHtml(x) + '</li>';
    var here = !x.id && /^[a-z-]+\.html$/.test(x.url), href = here ? x.url : safe(x.url), off = full ? '' : ' disabled title="' + esc(NO) + '"';
    return '<li><div class="proj-main">' + (href ? '<a class="proj-title" href="' + esc(href) + '"' + (here ? '' : ' target="_blank" rel="noopener noreferrer"') + '>' + esc(x.title) + '</a>' : '<span class="proj-title">' + esc(x.title) + '</span>') +
      (href ? '<span class="proj-meta">' + (here ? 'On BOLD.OS' : esc(new URL(href).hostname)) + '</span>' : '') +
      (x.text ? '<p class="proj-abstract">' + esc(x.text) + '</p>' : '') + '</div>' +
      (x.id ? '<div class="event-controls"><button type="button" class="btn-text app-edit" data-id="' + esc(x.id) + '" aria-label="Edit ' + esc(x.title) + '"' + off + '>Edit</button>' +
        '<button type="button" class="btn-text danger app-remove" data-id="' + esc(x.id) + '" aria-label="Remove ' + esc(x.title) + '"' + off + '>Remove</button></div>' : '') + '</li>';
  }
  var groupOf = function(x){ return x.id ? String(x.group || '').trim() || OTHER : BANK; };
  function render(){
    add.disabled = !full || links === null; add.title = full ? '' : NO;
    msg.hidden = links !== null;
    if (links === null) { msg.innerHTML = 'Loading&hellip;'; list.innerHTML = tabs.innerHTML = slot.innerHTML = ''; return; }
    var all = bankRows().concat(links.filter(function(l){ return groupOf(l) === BANK; }), links.filter(function(l){ return groupOf(l) !== BANK; }));
    var groups = all.map(groupOf).filter(function(g, i, a){ return a.indexOf(g) === i; })
      .sort(function(a, b){ return (b === BANK) - (a === BANK) || (a === OTHER) - (b === OTHER) || a.localeCompare(b); });
    if (groups.indexOf(tab) < 0) tab = '';
    var hit = all.filter(function(x){ return x.id && form === x.id || !q || (x.title + ' ' + (x.text || '') + ' ' + groupOf(x)).toLowerCase().indexOf(q) >= 0; });
    tabs.innerHTML = [''].concat(groups).map(function(g){
      var on = g === tab, n = g ? hit.filter(function(x){ return groupOf(x) === g; }).length : hit.length;
      return '<button class="tab' + (on ? ' active' : '') + '" type="button" role="tab" data-tab="' + esc(g) + '" aria-selected="' + on + '" aria-controls="appList"' + (on ? '' : ' tabindex="-1"') + '>' + esc(g || 'All') + '<span class="proj-count">' + n + '</span></button>';
    }).join('');
    var rows = hit.filter(function(x){ return !tab || groupOf(x) === tab; });
    list.innerHTML = rows.map(rowHtml).join('') || '<li class="proj-none"><p class="proj-empty">' + (q ? 'No apps match.' : 'None') + '</p></li>';
    slot.innerHTML = form === 'new' ? formHtml(null) : '';
  }
  function save(){
    var f = main.querySelector('.app-form'), err = f.querySelector('.ev-error'), v = function(c){ return f.querySelector(c).value.trim(); };
    var d = { title: v('.app-title'), url: safe(v('.app-url')), text: v('.app-text'), group: v('.app-group'), updatedBy: me, updatedAt: Date.now() };
    var bad = !d.title ? 'Give it a name.' : !d.url ? 'The address starts with https://' : '';
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    var b = f.querySelector('.app-save'); b.disabled = true;
    (form === 'new' ? col().add(d) : col().doc(form).set(d)).then(function(){ form = null; render(); }, function(e){
      console.error('[BOLD Lab] saving an app failed', e);
      b.disabled = false; err.textContent = 'Couldn’t save it — try again.'; err.hidden = false;
    });
  }
  main.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    var id = t.getAttribute('data-id'), has = function(c){ return t.classList.contains(c); };
    if (has('app-add') || has('app-edit')) { form = id || 'new'; render(); var i = main.querySelector('.app-title'); if (i) i.focus(); }
    else if (has('app-cancel')) { form = null; render(); }
    else if (has('app-save')) save();
    else if (has('app-remove')) {
      var x = links.filter(function(l){ return l.id === id; })[0];
      BOLD.confirmAlways({ title: 'Remove ' + x.title + '?', go: 'Remove', effects: ['Take it off Apps, for everyone'] }).then(function(ok){
        if (ok) col().doc(id).delete().catch(function(err){ console.error('[BOLD Lab] removing an app failed', err); alert('Couldn’t remove it — try again.'); });
      });
    }
  });
  search.addEventListener('input', function(){ q = search.value.trim().toLowerCase(); if (!form) render(); });
  tabs.addEventListener('click', function(e){
    var t = e.target.closest('.tab');
    if (t) pick(t.getAttribute('data-tab'));
  });
  // Left and right arrows, as on Projects' tabs.
  tabs.addEventListener('keydown', function(e){
    var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, all = Array.prototype.slice.call(tabs.querySelectorAll('.tab')), i = all.indexOf(document.activeElement);
    if (!step || i < 0) return;
    e.preventDefault(); pick(all[(i + step + all.length) % all.length].getAttribute('data-tab'));
    var on = tabs.querySelector('.tab.active'); if (on) on.focus();
  });
  function pick(g){ tab = g; form = null; render(); }
  BOLD.mountViewToggle(main.querySelector('.view-toggle'), document.getElementById('appViews'), 'boldApps:view');
  BOLD.onAccess(function(a){
    full = !!(a && a.fullWrite && !a.viewAs);
    if (!full) form = null;
    if (me && !main.querySelector('.app-form')) render();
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
      if (!main.querySelector('.app-form') || !form) render();
    }, function(err){
      if (!BOLD.getAuth().currentUser) return;
      console.error('[BOLD Lab] loading the apps failed', err); links = []; render();
    });
  });
})();
