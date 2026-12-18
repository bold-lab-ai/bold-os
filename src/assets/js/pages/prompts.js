// Prompts (prompts.html): what Sofya is told, each prompt by where it's used (prompt-list.js: functions/prompt-list.js).
// Each is a skill (skills/<key>), opened on its own page (prompt.html?prompt=<key>, pages/skill.js), where a change is
// proposed. A row: its name, when it last changed and the changes proposed to it, and what it's for. The search looks
// in their words too.
(function(){
  var esc = BOLD.escapeHtml, P = window.BoldPrompts;
  var at = document.getElementById('promptGroups'), loading = document.getElementById('promptLoading'), search = document.getElementById('promptSearch');
  if (!at || !BOLD.getAuth()) return;
  var db = null;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var docs = {}, open = {}, q = '';
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  function rowHtml(p){
    var d = docs[p.key], n = open[p.key] || 0;
    var meta = [p.locked ? 'locked' : '', d && d.updatedAt ? 'updated ' + day(d.updatedAt) : '', n ? n + (n === 1 ? ' change' : ' changes') + ' proposed' : ''].filter(Boolean);
    return '<li><div class="proj-main"><a class="proj-title" href="prompt.html?prompt=' + encodeURIComponent(p.key) + '">' + esc(p.title) + '</a>' +
      '<span class="proj-meta">' + meta.map(esc).join(' · ') + '</span><p class="proj-abstract">' + esc(p.what) + '</p></div></li>';
  }
  function render(){
    var groups = [], by = {};
    P.LIST.forEach(function(p){
      if (q && [p.title, p.what, p.key, (docs[p.key] || {}).body].join(' ').toLowerCase().indexOf(q) < 0) return;
      if (!by[p.group]) { by[p.group] = []; groups.push(p.group); }
      by[p.group].push(p);
    });
    at.innerHTML = groups.map(function(g){ return '<section class="prompt-group"><h2 class="mcp-head">' + esc(g) + '</h2><ul class="proj-list">' + by[g].map(rowHtml).join('') + '</ul></section>'; }).join('') ||
      '<p class="proj-empty">No prompt matches.</p>';
  }
  search.addEventListener('input', function(){ q = search.value.trim().toLowerCase(); if (loading.hidden) render(); });

  var stop = null, signIns = 0;
  BOLD.onUser(function(user){
    var mine = ++signIns;
    if (stop) { stop(); stop = null; }
    docs = {}; open = {};
    if (!user) return;
    stop = db.collection('skills').onSnapshot(function(snap){
      loading.hidden = true;
      docs = {}; snap.docs.forEach(function(d){ if (P.of(d.id)) docs[d.id] = d.data(); });
      render();
    }, function(err){ console.error('[BOLD Prompts] loading them failed', err); loading.textContent = 'Couldn’t load the prompts — reload to try again.'; });
    // Unfiltered, as Skills': a filter across collections needs its own index, and there are few.
    db.collectionGroup('proposals').get().then(function(snap){
      if (mine !== signIns) return;
      snap.docs.forEach(function(d){ var s = d.ref.parent.parent; if (s && s.parent.id === 'skills' && P.of(s.id) && d.data().status === 'open') open[s.id] = (open[s.id] || 0) + 1; });
      if (loading.hidden) render();
    }).catch(function(err){ console.error('[BOLD Prompts] loading the proposed changes failed', err); });
  });
})();
