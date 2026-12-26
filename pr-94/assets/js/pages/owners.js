// Page owners (owners.html): every page of BOLD.OS, by its section (the rows of Who can do what), and who's responsible
// for it (page-owners.js: functions/page-owners.js). The pages are the site's own (page-files.json, made by the build)
// those kept in Firestore (guides, skills, Jude's prompts, tools, the items of the lists), and the projects and problems,
// their submitter's unless someone was set (the submitters function). PIs and admins change
// who owns one, as do its own owners (the pageOwner function, which tells whoever's new); a page can have several.
(function(){
  var esc = BOLD.escapeHtml, O = window.BoldOwners;
  var root = document.getElementById('owners'), search = document.getElementById('owSearch'), whoIn = document.getElementById('owWho');
  if (!root || !BOLD.getAuth()) return;
  var db = firebase.firestore(BOLD.getApp());
  var owners = null, pages = null, docs = {}, people = null, draft = [], things = [], submitters = {}, editing = '', busy = false, error = '', q = '', who = '', me = '';

  var LISTS = BoldCollections.all.filter(function(d){ return d.own; });
  // What's kept in Firestore: its collection, its area, its page's address and what it's called.
  var STORES = [
    { store: 'guides', area: function(id){ return BOLD.GUIDE_AREAS[id] || 'guides'; }, href: BOLD.guideHref, kind: 'Guide' },
    { store: 'skills', area: 'skills', kind: 'Skill', href: function(id){ return (BoldPrompts.of(id) ? 'prompt.html?prompt=' : 'skill.html?skill=') + encodeURIComponent(id); } },
    { store: 'agentTools', area: 'tools', kind: 'Tool', href: function(id){ return 'tool.html?tool=' + encodeURIComponent(id); } }
  ].concat(LISTS.map(function(d){
    return { store: d.stores[0].store, area: d.area, kind: d.one.charAt(0).toUpperCase() + d.one.slice(1), href: function(id){ return d.stores[0].open + encodeURIComponent(id); } };
  }));

  // → [{ key, area, title, kind, href }]: one row a page.
  function rows(){
    var out = pages.map(function(p){
      // A page that shows one thing (which one is in its address) has no address of its own to open.
      var one = O.ONE.test(p.page) || LISTS.some(function(d){ return d.itemPage === p.page; });
      return { key: O.fileKey(p.page), area: p.area, title: p.page === 'index.html' ? 'Home' : p.title || p.page, kind: one ? 'Each one’s page' : '', href: one ? '' : p.page };
    });
    var seen = {};
    out.forEach(function(r){ seen[r.key] = true; });
    STORES.forEach(function(s){
      (docs[s.store] || []).forEach(function(d){
        var key = s.store + '/' + d.id, prompt = s.store === 'skills' && BoldPrompts.of(d.id);
        if (seen[key] || (s.store === 'guides' && BOLD.GUIDE_PAGES[d.id])) return;
        out.push({ key: key, area: typeof s.area === 'function' ? s.area(d.id) : s.area, title: d.title || d.id, kind: prompt ? 'Prompt' : s.kind, href: s.href(d.id) });
      });
    });
    things.forEach(function(t){ out.push({ key: t.key, area: t.area, title: t.title, kind: t.area === 'projects' ? 'Project' : 'Problem', href: t.href }); });
    return out;
  }
  // The owners set, and each project's and problem's submitter where nobody was.
  function all(){ return Object.assign({}, submitters, Object.keys(owners).reduce(function(o, k){ if (O.own(owners, k).length) o[k] = owners[k]; return o; }, {})); }
  function areaName(a){ return a ? BOLD.areaName(a) : 'Other pages'; }

  function ownerCell(key, area, title){
    if (editing === key) {
      var up = key === O.SITE ? null : O.ownersOf(Object.assign(all(), submitters[key] ? {} : nothing(key), submitters[key] ? only(key) : {}), key, area);
      return '<div class="ow-edit event-form">' + (draft.length ? '<ul class="ow-draft">' + draft.map(function(p){
          return '<li>' + esc(p.name || 'Someone') + ' <button type="button" class="btn-text ow-drop" data-id="' + esc(p.slackId) + '" aria-label="Take ' + esc(p.name || 'them') + ' off"' + (busy ? ' disabled' : '') + '>×</button></li>'; }).join('') + '</ul>'
        : '<p class="ow-none">' + (up ? esc(O.names(up.owners.map(nameOf))) + ' (' + (up.key === key ? 'submitted it' : (up.key === O.SITE ? 'BOLD.OS’s' : 'its section’s') + ' ' + (up.owners.length > 1 ? 'owners' : 'owner')) + ')' : 'No owner') + '</p>') +
        '<select class="ow-in" aria-label="Add an owner of ' + esc(title) + '"' + (people && !busy ? '' : ' disabled') + '>' +
        (people ? BoldPeopleSelect.options(people.filter(function(p){ return !draft.some(function(x){ return x.slackId === p.id; }); }), '', draft.length ? 'Add another owner' : 'Add an owner') : '<option>Loading…</option>') + '</select>' +
        '<p class="ev-error" role="alert"' + (error ? '' : ' hidden') + '>' + esc(error) + '</p>' +
        '<div class="event-form-actions"><button type="button" class="ev-save ow-save"' + (busy || !people ? ' disabled' : '') + '>Save</button><button type="button" class="ev-cancel ow-cancel">Cancel</button></div></div>';
    }
    var o = O.ownersOf(all(), key, area), own = o && o.key === key;
    return (o ? o.owners.map(function(p){ return '<a class="ow-name' + (own ? '' : ' is-set') + '" href="person.html?id=' + encodeURIComponent(p.slackId) + '"' + (own ? '' : ' title="' + (o.key === O.SITE ? 'Owns BOLD.OS' : 'Owns its section') + '"') + '>' + esc(nameOf(p)) + '</a>'; }).join(', ')
      : '<span class="ow-none">No owner</span>') +
      BOLD.pencilButton(' data-key="' + esc(key) + '"', BOLD.isFullWrite() || (own && o.owners.some(function(p){ return p.slackId === me; })) ? '' : 'Only its own owners, PIs and admins can change who owns it', 'who owns ' + title, 'ow-pick');
  }
  function nameOf(p){ return p.name || 'Someone'; }
  function only(key){ var o = {}; o[key] = submitters[key]; return o; }
  function nothing(key){ var o = {}; o[key] = null; return o; }

  function render(){
    if (!owners || !pages) return;
    var list = rows(), set = all(), names = {}, groups = {}, order = [];
    list.forEach(function(r){
      r.owner = O.ownersOf(set, r.key, r.area);
      if (r.owner) r.owner.owners.forEach(function(p){ names[p.slackId] = nameOf(p); });
    });
    var opts = '<option value="">All owners</option>' + Object.keys(names).sort(function(a, b){ return names[a].localeCompare(names[b]); })
      .map(function(id){ return '<option value="' + esc(id) + '">' + esc(names[id]) + '</option>'; }).join('') + (list.some(function(r){ return !r.owner; }) ? '<option value="none">No owner</option>' : '');
    if (whoIn.innerHTML !== opts) { whoIn.innerHTML = opts; whoIn.value = who; if (whoIn.value !== who) { who = ''; whoIn.value = ''; } }
    list.forEach(function(r){
      if (who && (who === 'none' ? r.owner : !r.owner || !r.owner.owners.some(function(p){ return p.slackId === who; }))) return;
      if (q && (r.title + ' ' + r.kind + ' ' + areaName(r.area)).toLowerCase().indexOf(q) < 0) return;
      if (!groups[r.area]) { groups[r.area] = []; order.push(r.area); }
      groups[r.area].push(r);
    });
    order.sort(function(a, b){ return !a - !b || areaName(a).localeCompare(areaName(b)); });
    var head = q || who ? '' : '<section class="ow-set"><div class="ow-row ow-head"><h2>All of BOLD.OS</h2><div class="ow-owner">' + ownerCell(O.SITE, '', 'BOLD.OS') + '</div></div></section>';
    root.innerHTML = head + (order.map(function(a){
      return '<section class="ow-set"><div class="ow-row ow-head"><h2>' + esc(areaName(a)) + '</h2><div class="ow-owner">' + (a ? ownerCell(O.setKey(a), a, areaName(a)) : '') + '</div></div><ul>' +
        groups[a].sort(function(x, y){ return !!x.kind - !!y.kind || x.kind.localeCompare(y.kind) || x.title.localeCompare(y.title); }).map(function(r){
          return '<li class="ow-row"><div class="ow-page">' + (r.href ? '<a href="' + esc(r.href) + '">' + esc(r.title) + '</a>' : esc(r.title)) + (r.kind ? '<span class="ow-kind">' + esc(r.kind) + '</span>' : '') + '</div>' +
            '<div class="ow-owner">' + ownerCell(r.key, r.area, r.title) + '</div></li>';
        }).join('') + '</ul></section>';
    }).join('') || '<p class="proj-msg">No page matches.</p>');
  }

  function titleOf(key){
    if (key === O.SITE) return 'BOLD.OS';
    if (/^set:/.test(key)) return 'the ' + areaName(key.slice(4)) + ' pages';
    var r = rows().filter(function(x){ return x.key === key; })[0];
    return r ? '“' + r.title + '”' : 'a page';
  }
  function save(){
    var key = editing, title = titleOf(key), was = O.own(all(), key), to = draft.slice(), id = function(p){ return p.slackId; };
    var added = to.filter(function(p){ return was.map(id).indexOf(p.slackId) < 0; }), gone = was.filter(function(p){ return to.map(id).indexOf(p.slackId) < 0; });
    if ((!added.length && !gone.length) || (!to.length && !O.own(owners, key).length)) { editing = ''; render(); return; }
    var names = O.names(added.map(nameOf));
    BOLD.confirmAction({ title: 'Change who owns ' + title + '?', go: 'Save', effects: (added.length && O.isThing(key) ? ['Notify ' + names + ', here and on Slack', 'Send them the questions people ask about it'] : added.length ? ['Notify ' + names + ', here and on Slack',
      'Ask them to review the proposed changes to it that are open, and every one from now on', 'Ask them to review each new pull request that changes it, on GitHub'] : [])
      .concat(gone.length ? [O.isThing(key) ? 'Stop sending ' + O.names(gone.map(nameOf)) + ' the questions about it' : 'Stop asking ' + O.names(gone.map(nameOf)) + ' to review changes to it'] : []) }).then(function(ok){
      if (!ok) return;
      busy = true; error = ''; render();
      firebase.app().functions('europe-west2').httpsCallable('pageOwner')({ key: key, slackIds: to.map(id), title: title }).then(function(){ busy = false; editing = ''; render(); }, function(err){
        busy = false; error = (err && err.message) || 'Couldn’t save — try again.'; render();
      });
    });
  }
  root.addEventListener('change', function(e){
    if (!e.target.classList.contains('ow-in') || !e.target.value) return;
    var p = people.filter(function(x){ return x.id === e.target.value; })[0];
    if (p) draft.push({ slackId: p.id, name: p.name });
    error = ''; render(); root.querySelector('.ow-in').focus();
  });
  root.addEventListener('click', function(e){
    var b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.classList.contains('ow-pick')) {
      editing = b.dataset.key; draft = O.own(all(), editing).slice(); error = ''; render();
      BoldPeopleSelect.load().then(function(list){ people = list; render(); var s = root.querySelector('.ow-in'); if (s) s.focus(); }, function(){ error = 'Couldn’t load people — try again.'; render(); });
    } else if (b.classList.contains('ow-drop')) { draft = draft.filter(function(p){ return p.slackId !== b.dataset.id; }); error = ''; render(); root.querySelector('.ow-in').focus(); }
    else if (b.classList.contains('ow-cancel')) { editing = ''; render(); }
    else if (b.classList.contains('ow-save')) save();
  });
  search.addEventListener('input', function(){ q = search.value.trim().toLowerCase(); render(); });
  whoIn.addEventListener('change', function(){ who = whoIn.value; render(); });

  function fail(err){ console.error('[BOLD Page owners] loading failed', err); root.innerHTML = '<p class="proj-msg">Couldn’t load the pages — reload to try again.</p>'; }
  var stop = null;
  BOLD.onUser(function(user){
    if (stop) { stop(); stop = null; }
    owners = null; docs = {};
    if (!user) return;
    (user.providerData || []).forEach(function(p){ if (p && p.providerId === 'oidc.slack') me = p.uid; });
    stop = db.collection('settings').doc('pageOwners').onSnapshot(function(s){ owners = (s.exists && s.data().owners) || {}; if (!editing) render(); }, fail);
    if (!pages) fetch('page-files.json').then(function(r){ if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function(d){ pages = d.pages; render(); }).catch(fail);
    things = []; submitters = {};
    firebase.app().functions('europe-west2').httpsCallable('submitters')({}).then(function(r){
      things = r.data.things; things.forEach(function(t){ submitters[t.key] = t.submitter; });
      if (!editing) render();
    }, function(err){ console.error('[BOLD Page owners] loading the projects and problems failed', err); });
    // A kind of page they can't see isn't listed.
    STORES.forEach(function(s){
      db.collection(s.store).get().then(function(snap){ docs[s.store] = snap.docs.map(function(d){ return { id: d.id, title: d.data().title }; }); if (!editing) render(); })
        .catch(function(err){ if (err.code !== 'permission-denied') console.error('[BOLD Page owners] loading ' + s.store + ' failed', err); });
    });
  });
  BOLD.onAccess(function(){ if (!editing) render(); });
})();
