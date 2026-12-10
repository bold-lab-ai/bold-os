// used.html: everything the monitor counts (functions/monitor.js), most used first: one read of each area's
// things this person sees (consumed/{area}/things).
(function(){
  var T = window.BoldThings, esc = BOLD.escapeHtml, body = document.getElementById('usedBody');
  var list = null, failed = false, type = '', query = '', sort = 'used', asked = '';
  var AREAS = Object.keys(T.TYPES).map(function(k){ return T.TYPES[k].area; }).filter(function(a, i, all){ return all.indexOf(a) === i; });
  body.innerHTML = '<div class="us-bar"><select class="us-type" aria-label="Kind"></select><input type="search" class="us-q" placeholder="Search" aria-label="Search"></div><div class="us-list"></div>';
  var typeEl = body.querySelector('.us-type'), listEl = body.querySelector('.us-list');
  function draw(){
    if (!list) { listEl.innerHTML = '<p class="proj-msg">' + (failed ? 'Couldn’t load this — try reloading the page.' : 'Loading&hellip;') + '</p>'; return; }
    var have = Object.keys(T.TYPES).filter(function(k){ return list.some(function(x){ return x.type === k; }); });
    typeEl.innerHTML = '<option value="">Everything</option>' + have.map(function(k){ return '<option value="' + k + '"' + (k === type ? ' selected' : '') + '>' + esc(T.TYPES[k].label) + '</option>'; }).join('');
    var q = query.trim().toLowerCase(), other = sort === 'used' ? 'viewed' : 'used';
    var shown = list.filter(function(x){ return (!type || x.type === type) && (!q || String(x.title).toLowerCase().indexOf(q) >= 0); })
      .sort(function(a, b){ return (b[sort] - a[sort]) || (b[other] - a[other]) || String(a.title).localeCompare(String(b.title)); });
    var head = function(k, label, tip){ return '<th scope="col" class="us-n"' + (sort === k ? ' aria-sort="descending"' : '') + '><button type="button" class="btn-text" data-sort="' + k + '" title="' + esc(tip) + '">' + label + '</button></th>'; };
    listEl.innerHTML = !shown.length ? '<p class="proj-msg">' + (list.length ? 'Nothing matches.' : 'Nothing yet.') + '</p>' :
      '<table class="us-table"><thead><tr><th scope="col">What</th>' + head('viewed', 'Viewed', T.viewedTip()) + head('used', 'Used', T.usedTip('').replace(' Click to see who.', '')) + '</tr></thead><tbody>' +
      shown.slice(0, 300).map(function(x){
        return '<tr><td><a href="' + esc(x.href) + '">' + esc(x.title) + '</a><span class="us-kind">' + esc((T.TYPES[x.type] || {}).label || '') + '</span></td><td class="us-n">' + x.viewed + '</td><td class="us-n">' +
          ((T.TYPES[x.type] || {}).viewsOnly ? '<span title="Only views are counted for this">—</span>' : x.used) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  typeEl.addEventListener('change', function(){ type = typeEl.value; draw(); });
  body.querySelector('.us-q').addEventListener('input', function(e){ query = e.target.value; draw(); });
  listEl.addEventListener('click', function(e){ var b = e.target.closest('[data-sort]'); if (b) { sort = b.getAttribute('data-sort'); draw(); } });
  BOLD.onAccess(function(a){
    if (!a.e) return;
    var areas = AREAS.filter(function(x){ return x === 'site' || BOLD.can(x, 'view'); }), key = a.e + areas.join();
    if (key === asked) return;
    asked = key;
    var db = firebase.firestore(BOLD.getApp());
    Promise.all(areas.map(function(x){ return db.collection('consumed').doc(x).collection('things').get(); })).then(function(r){
      if (asked !== key) return;
      list = [].concat.apply([], r.map(function(s){ return s.docs.map(function(d){ return d.data(); }); })); failed = false; draw();
    }, function(err){ if (asked !== key) return; console.error('[BOLD Monitor] loading failed', err); failed = true; draw(); });
  });
})();
