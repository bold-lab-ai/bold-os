// The clusters' own (functions/collections.js): a row says who runs it, its GPUs and, where its servers report, how many are
// free; a cluster's page lists its servers with their live numbers. Only those we run have any: gpuServers/{id}.cluster.
(function(){
  var esc = BOLD.escapeHtml, M = window.BoldGpuServers, servers = null, stop = null, drawn = null;
  function follow(db, redraw){
    drawn = redraw;
    if (stop || !BOLD.can('gpu-servers', 'view')) return;
    stop = db.collection('gpuServers').onSnapshot(function(s){
      servers = s.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      if (drawn) drawn();
    }, function(err){ stop = null; if (BOLD.getAuth().currentUser) console.error('[BOLD Clusters] loading the servers failed', err); });
  }
  function of(id){ var now = Date.now(); return (servers || []).filter(function(s){ return s.cluster === id; }).map(function(s){ return M.evaluateServer(s, now); }); }
  function free(list){ var f = M.summarizeFleet(list); return f.serversOnline ? f.gpusFree + ' of ' + f.gpusOnline + ' GPUs free now' : ''; }
  BoldLists.extend('clusters', {
    meta: function(row){
      var d = row.data;
      return [d.managed === 'us' ? 'Run by us' : d.provider || 'Run by someone else', d.gpus, free(of(row.id))].filter(Boolean).join(' · ');
    },
    loaded: function(db, rows, redraw){ follow(db, redraw); },
    page: function(el, item, db){
      var draw = function(){
        var list = of(item.id), can = BOLD.can('gpu-servers', 'edit');
        if (!el.isConnected || (!list.length && item.managed !== 'us')) { el.innerHTML = ''; return; }
        var hasTiers = list.some(function(e){ return !!e.tier; });
        var rowHtml = function(e){
          return '<li><div class="proj-main"><a class="proj-title" href="gpu-server.html?id=' + encodeURIComponent(e.id) + '">' + esc(e.name) + '</a><span class="proj-meta">' +
            esc([e.gpuModel + ' × ' + e.gpusTotal, e.online ? e.gpusFree + ' free' : e.label, e.sharedHomeGroup ? 'shared /home: ' + e.sharedHomeGroup : ''].filter(Boolean).join(' · ')) + '</span></div></li>';
        };
        var bodyHtml = '';
        if (!list.length) {
          bodyHtml = '<p class="proj-empty">No servers added yet.</p>';
        } else if (hasTiers) {
          var byTier = {};
          list.forEach(function(e){
            var k = e.tier || 'Other';
            if (!byTier[k]) byTier[k] = [];
            byTier[k].push(e);
          });
          var tierKeys = Object.keys(byTier).sort(function(a, b){
            if (a === 'Other') return 1;
            if (b === 'Other') return -1;
            var va = (byTier[a][0] && byTier[a][0].vramTotalGb && byTier[a][0].gpusTotal) ? byTier[a][0].vramTotalGb / byTier[a][0].gpusTotal : 1e9;
            var vb = (byTier[b][0] && byTier[b][0].vramTotalGb && byTier[b][0].gpusTotal) ? byTier[b][0].vramTotalGb / byTier[b][0].gpusTotal : 1e9;
            return va - vb || a.localeCompare(b, undefined, { numeric: true });
          });
          bodyHtml = tierKeys.map(function(k){
            var items = byTier[k].slice().sort(function(a, b){ return a.name.localeCompare(b.name, undefined, { numeric: true }); });
            var tf = M.summarizeFleet(items);
            return '<p class="proj-meta" style="margin-top:12px"><strong>' + esc(k) + '</strong>' +
              (tf.serversOnline ? ' · ' + esc(tf.gpusFree + ' of ' + tf.gpusOnline + ' GPUs free') : '') + '</p>' +
              '<ul class="proj-list">' + items.map(rowHtml).join('') + '</ul>';
          }).join('');
        } else {
          bodyHtml = '<ul class="proj-list">' + list.slice().sort(function(a, b){ return a.name.localeCompare(b.name, undefined, { numeric: true }); }).map(rowHtml).join('') + '</ul>';
        }
        var sync = M.collapseSyncTargets ? M.collapseSyncTargets(list) : { hosts: [], groups: [] };
        var syncHint = sync.groups.length
          ? '<p class="proj-meta">Shared /home sync groups: ' + sync.groups.map(function(g){
              return '<code>' + esc(g.group) + '</code> (syncing to <code>' + esc(g.representative) + '</code> covers ' + g.members.length + ' nodes)';
            }).join('; ') + '.</p>'
          : '';
        el.innerHTML = '<div class="proj-group"><h3>Servers<span class="proj-count">' + (list.length || '') + '</span></h3>' +
          (free(list) ? '<p class="proj-meta">' + esc(free(list)) + '</p>' : '') +
          syncHint +
          bodyHtml +
          '<p class="cl-links"><a class="btn-text' + (can ? '' : ' is-off') + '"' + (can ? ' href="gpu-servers.html?cluster=' + encodeURIComponent(item.id) + '#new"' : ' title="' + esc(BOLD.cannotReason('gpu-servers', 'edit')) + '"') + '>+ Add a server</a> ' +
            '<a class="btn-text" href="gpu-servers.html?cluster=' + encodeURIComponent(item.id) + '">All servers, live</a></p></div>';
      };
      follow(db, draw); draw();
    },
  });
})();
