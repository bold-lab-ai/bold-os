// The GPU servers' own (functions/collections.js): live numbers from each one's reporter (functions/gpu-servers.js, every
// minute), the fleet's totals over the list, the reporters' keys, and, on a server's page, its numbers in full, a manual status
// for one with no reporter, and maintenance. Evaluated here every 15 s, so one that stops reporting goes offline by itself.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml, M = window.BoldGpuServers, servers = [];
  var HEARTBEAT_URL = 'https://europe-west2-' + ((window.BOLD_CONFIG && window.BOLD_CONFIG.projectId) || 'bold-d7ff2') + '.cloudfunctions.net/gpuHeartbeat';
  var callToken = function(data){ return firebase.app().functions('europe-west2').httpsCallable('gpuServerToken')(data).then(function(r){ return r.data; }); };
  function mayEdit(){ return BOLD.can('gpu-servers', 'edit'); }
  function errText(e, fallback){ return e && e.message && e.code !== 'permission-denied' ? e.message : fallback; }
  function evaluate(d, id){ return M.evaluateServer(Object.assign({ id: id }, d), Date.now()); }
  function probationBadge(e){ return BoldCollections.onProbation(e.server, Date.now()) ? ' <span class="badge">On probation</span>' : ''; }
  var openIds = {};   // servers unfolded in the list, across redraws
  document.addEventListener('toggle', function(ev){
    var d = ev.target, id = d.classList && d.classList.contains('gpu-line') && d.getAttribute('data-id');
    if (id) { if (d.open) openIds[id] = true; else delete openIds[id]; }
  }, true);

  // ---------- the totals, over the list ----------
  var box = null, issuesCard = null, keysPanel = null;
  function el(id){ return box.querySelector('[data-el="' + id + '"]'); }
  function stat(id, label, tag){ return '<' + (tag ? 'button type="button" class="gpu-stat gpu-stat-btn" data-el="sumIssuesCard"' : 'div class="gpu-stat"') + '><span class="gpu-stat-label">' + label + '</span><strong class="gpu-stat-val" data-el="' + id + '">—</strong><span class="gpu-stat-sub" data-el="' + id + 'Sub"></span></' + (tag || 'div') + '>'; }
  function above(slot, rows){
    if (!box) {
      box = document.createElement('div');
      box.innerHTML = '<div class="gpu-summary" aria-label="Fleet capacity summary">' + stat('sumGpus', 'GPUs available') + stat('sumVram', 'VRAM available') + stat('sumServers', 'Servers online') + stat('sumIssues', 'Attention needed', 'button') + '</div>' +
        '<button type="button" class="btn-text gpu-keys-open">Reporter keys</button><div data-el="keys" hidden></div>';
      issuesCard = el('sumIssuesCard'); keysPanel = el('keys');
      issuesCard.addEventListener('click', function(){ var t = document.querySelector('.tab[data-tab="' + (location.hash === '#issues' ? 'all' : 'issues') + '"]'); if (t) t.click(); });
      box.addEventListener('click', keyClick);
    }
    if (box.parentNode !== slot) slot.appendChild(box);
    servers = rows.map(function(r){ return Object.assign({ id: r.id }, r.data); });
    updateSummary(M.summarizeFleet(servers.map(function(s){ return M.evaluateServer(s, Date.now()); })));
    var b = box.querySelector('.gpu-keys-open'); b.disabled = !mayEdit(); b.title = mayEdit() ? '' : BOLD.cannotReason('gpu-servers', 'edit');
  }

  function updateSummary(fleet){
    el('sumGpus').textContent = fleet.gpusFree + ' / ' + fleet.gpusTotal;
    el('sumGpusSub').textContent = fleet.gpusOnline < fleet.gpusTotal
      ? fleet.gpusOnline + ' online · ' + fleet.gpusBusy + ' busy'
      : fleet.gpusBusy + ' busy across fleet';

    el('sumVram').textContent = M.formatGb(fleet.vramFreeGb);
    el('sumVramSub').textContent = fleet.vramTotalGb > 0
      ? 'of ' + M.formatGb(fleet.vramTotalGb) + ' total (' + M.formatGb(fleet.vramUsedGb) + ' used)'
      : 'Waiting for telemetry';

    el('sumServers').textContent = fleet.serversOnline + ' / ' + fleet.serversTotal;
    var serverNotes = [];
    if (fleet.serversMaintenance) serverNotes.push(fleet.serversMaintenance + ' maintenance');
    if (fleet.serversAwaiting) serverNotes.push(fleet.serversAwaiting + ' awaiting heartbeat');
    el('sumServersSub').textContent = serverNotes.length ? serverNotes.join(' · ') : 'Reporting live';

    issuesCard.classList.toggle('has-issues', fleet.issuesCount > 0);
    issuesCard.classList.toggle('is-nominal', fleet.serversTotal > 0 && fleet.issuesCount === 0);
    el('sumIssues').textContent = fleet.issuesCount ? String(fleet.issuesCount) : 'All clear';
    var issueBits = [];
    if (fleet.serversOffline) issueBits.push(fleet.serversOffline + ' offline');
    if (fleet.serversFault) issueBits.push(fleet.serversFault + ' GPU fault');
    if (fleet.serversOverloaded) issueBits.push(fleet.serversOverloaded + ' overloaded');
    if (fleet.serversAwaiting) issueBits.push(fleet.serversAwaiting + ' no heartbeat');
    el('sumIssuesSub').textContent = issueBits.length ? issueBits.join(' · ') : 'No offline or overloaded hosts';

  }

  function gpuStripHtml(e){
    if (!e.gpus.length) return '';
    return '<div class="gpu-strip" aria-label="Per-GPU utilization">' + e.gpus.map(function(g){
      var pct = Math.round(M.gpuMemPct(g));
      var util = Math.round(Number(g.utilPct || 0));
      var tone = M.gpuTone(g, e.overloadPct);
      var fill = Math.max(pct, util);
      var tip = 'GPU ' + g.index + (g.name ? ' · ' + g.name : '') +
        ' · Util ' + util + '% · VRAM ' + M.formatGb((g.memUsedMb || 0) / 1024) + '/' + M.formatGb((g.memTotalMb || 0) / 1024) +
        (g.tempC ? ' · ' + g.tempC + '°C' : '') +
        (g.processes ? ' · ' + g.processes + ' job' + (g.processes === 1 ? '' : 's') : '');
      return '<div class="gpu-tile is-' + tone + '" title="' + esc(tip) + '">' +
        '<span class="gpu-tile-id">G' + esc(String(g.index)) + '</span>' +
        '<span class="gpu-tile-bar"><span class="gpu-tile-fill" style="width:' + Math.min(100, Math.max(0, fill)) + '%"></span></span>' +
        '<span class="gpu-tile-pct">' + (tone === 'free' ? 'free' : pct + '%') + '</span>' +
      '</div>';
    }).join('') + '</div>';
  }

  function detailsHtml(e){
    var body = detailsBodyHtml(e);
    return body ? '<details class="gpu-details"><summary>Details</summary><div class="gpu-details-body">' + body + '</div></details>' : '';
  }

  // page: on its own page, which has its notes itself.
  function detailsBodyHtml(e, page){
    var s = page ? Object.assign({}, e.server, { notes: '', maintenanceNote: '' }) : e.server;
    var hasGpus = e.gpus.length > 0;
    var hasHost = !!e.host;
    var hasNotes = !!(s.notes || s.maintenanceNote);
    if (!hasGpus && !hasHost && !hasNotes) return '';

    var body = '';
    if (hasGpus) {
      body += '<div class="gpu-table-wrap"><table class="gpu-table"><thead><tr>' +
        '<th>GPU</th><th>Model</th><th>Util</th><th>VRAM</th><th>Temp</th><th>Power</th><th>Jobs</th>' +
      '</tr></thead><tbody>' + e.gpus.map(function(g){
        var pct = Math.round(M.gpuMemPct(g));
        var power = g.powerW !== undefined ? Math.round(g.powerW) + (g.powerLimitW ? '/' + Math.round(g.powerLimitW) + 'W' : 'W') : '—';
        return '<tr>' +
          '<td>#' + esc(String(g.index)) + '</td>' +
          '<td>' + esc(g.name || e.gpuModel) + '</td>' +
          '<td>' + Math.round(Number(g.utilPct || 0)) + '%</td>' +
          '<td>' + esc(M.formatGb((g.memUsedMb || 0) / 1024)) + ' / ' + esc(M.formatGb((g.memTotalMb || 0) / 1024)) + ' (' + pct + '%)</td>' +
          '<td>' + (g.tempC ? Math.round(g.tempC) + '°C' : '—') + '</td>' +
          '<td>' + esc(power) + '</td>' +
          '<td>' + esc(String(g.processes || 0)) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
    }
    if (hasHost) {
      var h = e.host;
      var hBits = [];
      if (h.cpuLoad1 !== undefined) hBits.push('CPU load: ' + Number(h.cpuLoad1).toFixed(1) + (h.cpuCores ? ' / ' + h.cpuCores + ' cores' : ''));
      if (h.memTotalGb) hBits.push('Host RAM: ' + M.formatGb(h.memUsedGb) + ' / ' + M.formatGb(h.memTotalGb) + ' (' + e.hostMemPct + '%)');
      if (h.diskUsedPct !== undefined) hBits.push('Disk: ' + Math.round(h.diskUsedPct) + '% used');
      if (h.uptimeSec) hBits.push('Uptime: ' + M.formatAge(h.uptimeSec * 1000));
      if (hBits.length) body += '<div class="gpu-host-line">' + hBits.map(function(b){ return '<span>' + esc(b) + '</span>'; }).join('') + '</div>';
    }
    if (s.maintenanceNote) {
      body += '<div class="gpu-notes-body"><p><strong>Maintenance:</strong> ' + esc(s.maintenanceNote) + '</p></div>';
    }
    if (s.notes) {
      body += '<div class="gpu-notes-body md-desc">' + BoldMarkdown.render(s.notes) + '</div>';
    }
    return body;
  }

  function metricsOf(e){
    var vramTone = e.vramPct >= e.overloadPct ? 'danger' : e.vramPct >= 70 ? 'warn' : 'success';
    var metrics = [];
    if (e.online) {
      metrics.push('<span class="gpu-metric"><strong>' + e.gpusFree + ' / ' + e.gpusTotal + '</strong> GPUs free</span>');
      if (e.vramTotalGb > 0) {
        metrics.push('<span class="gpu-metric gpu-vram-wrap">VRAM <strong>' + esc(M.formatGb(e.vramFreeGb)) + '</strong> free ' +
          '<span class="gpu-bar" title="' + e.vramPct + '% VRAM used"><span class="gpu-bar-fill is-' + vramTone + '" style="width:' + e.vramPct + '%"></span></span> ' +
          e.vramPct + '%</span>');
      }
      metrics.push('<span class="gpu-metric">Avg util <strong>' + e.avgUtilPct + '%</strong></span>');
      if (e.maxTempC) metrics.push('<span class="gpu-metric">Max temp <strong>' + e.maxTempC + '°C</strong></span>');
      if (e.totalProcesses) metrics.push('<span class="gpu-metric"><strong>' + e.totalProcesses + '</strong> active job' + (e.totalProcesses === 1 ? '' : 's') + '</span>');
    } else if (e.vramTotalGb > 0) {
      metrics.push('<span class="gpu-metric">Installed: <strong>' + e.gpusTotal + ' GPUs</strong> · ' + esc(M.formatGb(e.vramTotalGb)) + ' VRAM</span>');
    }
    var seen = e.reportedAt
      ? (e.source === 'manual' ? 'Manual update ' : 'Heartbeat ') + M.formatAge(e.ageMs) + ' ago'
      : 'No heartbeat yet';
    metrics.push('<span class="gpu-metric">' + esc(seen) + '</span>');
    return metrics;
  }
  function serverRowHtml(e){
    var s = e.server;
    var sub = [esc(e.gpuModel) + ' × ' + e.gpusTotal];
    if (s.location) sub.push(esc(s.location));
    if (s.hostname) sub.push('<code>' + esc(s.hostname) + '</code>');
    sub.push('id: <code>' + esc(e.id) + '</code>');

    var metrics = metricsOf(e);

    var reasonClass = e.tone === 'danger' ? ' is-danger' : (e.status === 'overloaded' || e.status === 'awaiting' ? ' is-warn' : '');

    return '<div class="gpu-body">' +
      '<div class="gpu-row-head">' +
        '<div class="gpu-title-wrap">' +
          '<div class="gpu-name">' + '<a href="gpu-server.html?id=' + encodeURIComponent(e.id) + '">' + esc(e.name) + '</a>' + probationBadge(e) + '</div>' +
          '<div class="gpu-sub">' + sub.join(' · ') + '</div>' +
        '</div>' +
        '<div class="gpu-status-wrap">' +
          '<span class="gpu-badge is-' + e.tone + '"><span class="gpu-dot is-' + e.tone + '" aria-hidden="true"></span>' + esc(e.label) + '</span>' +
        '</div>' +
      '</div>' +
      '<p class="gpu-reason' + reasonClass + '">' + esc(e.reasons.join(' · ')) + '</p>' +
      '<div class="gpu-metrics">' + metrics.join('') + '</div>' +
      (e.online ? gpuStripHtml(e) : '') +
      detailsHtml(e) +
    '</div>';
  }

  function gpuCellsHtml(e){
    var cells = e.online && e.gpus.length
      ? e.gpus.map(function(g){
          var tone = M.gpuTone(g, e.overloadPct);
          var tip = 'GPU ' + g.index + ' · ' + (tone === 'free' ? 'free' : Math.round(Number(g.utilPct || 0)) + '% util, ' + Math.round(M.gpuMemPct(g)) + '% VRAM');
          return '<span class="gpu-cell is-' + tone + '" title="' + esc(tip) + '"></span>';
        })
      : [];
    for (var i = cells.length; i < e.gpusTotal; i++) cells.push('<span class="gpu-cell is-off" title="No data"></span>');
    return '<span class="gpu-cells" aria-hidden="true">' + cells.join('') + '</span>';
  }

  function serverLineHtml(e){
    var seen = e.reportedAt ? M.formatAge(e.ageMs) + ' ago' : '—';
    var reason = e.reasons.join(' · ');
    return '<details class="gpu-line is-' + e.tone + '" data-id="' + esc(e.id) + '"' + (openIds[e.id] ? ' open' : '') + '>' +
      '<summary class="gpu-line-sum">' +
        '<span class="gpu-line-name"><span class="gpu-dot is-' + e.tone + '" title="' + esc(e.label + (reason ? ': ' + reason : '')) + '"></span>' +
          '<strong>' + esc(e.name) + '</strong>' + probationBadge(e) + '</span>' +
        '<span class="gpu-line-model">' + esc(e.gpuModel) + ' × ' + e.gpusTotal + '</span>' +
        gpuCellsHtml(e) +
        '<span class="gpu-line-num" title="GPUs free">' + (e.online ? e.gpusFree + '/' + e.gpusTotal : '—') + '</span>' +
        '<span class="gpu-line-num" title="VRAM free">' + (e.online && e.vramTotalGb > 0 ? esc(M.formatGb(e.vramFreeGb)) : '—') + '</span>' +
        '<span class="gpu-line-seen" title="Last heartbeat">' + esc(seen) + '</span>' +
      '</summary>' +
      '<div class="gpu-line-body">' +
        '<p class="gpu-reason' + (e.tone === 'danger' ? ' is-danger' : e.tone === 'warn' ? ' is-warn' : '') + '">' +
          '<span class="gpu-badge is-' + e.tone + '">' + esc(e.label) + '</span> ' + esc(reason) + '</p>' +
        '<p class="gpu-sub">' + [e.server.location ? esc(e.server.location) : '', e.server.hostname ? '<code>' + esc(e.server.hostname) + '</code>' : '', 'id: <code>' + esc(e.id) + '</code>'].filter(Boolean).join(' · ') + '</p>' +
        detailsBodyHtml(e) +
        '<p class="gpu-controls"><a class="btn-text" href="gpu-server.html?id=' + encodeURIComponent(e.id) + '">Its page: edit, status, comments</a></p>' +
      '</div>' +
    '</details>';
  }

  // ---------- reporter keys ----------
  var keysResetForm = false, keysOpen = false, keysList = null, keysError = '', createdToken = null, keysBusy = false;
  function renderKeysPanel(){
    // What's typed in the key form outlives a redraw (a key list loading, an error), until a key is made.
    var oldLabel = keysPanel.querySelector('.gk-label'), oldScope = keysPanel.querySelector('.gk-scope');
    var keep = keysResetForm ? null : { label: oldLabel ? oldLabel.value : '', scope: oldScope ? oldScope.value : '' };
    keysResetForm = false;
    if (!keysOpen || !mayEdit()) {
      keysPanel.hidden = true;
      keysPanel.innerHTML = '';
      return;
    }
    keysPanel.hidden = false;
    var serverOpts = '<option value="">Any server (cluster key)</option>' +
      (servers || []).slice().sort(function(a, b){ return String(a.name).localeCompare(String(b.name)); }).map(function(s){
        return '<option value="' + esc(s.id) + '">' + esc(s.name) + ' (' + esc(s.id) + ')</option>';
      }).join('');

    var revealHtml = '';
    if (createdToken) {
      var sid = createdToken.serverId || '<server-id>';
      var snippet = '# Save in /etc/default/bold-gpu-report (chmod 600) or export in cron:\n' +
        'export BOLD_GPU_TOKEN="' + createdToken.token + '"\n' +
        'python3 scripts/gpu-report.py --server-id ' + sid + ' --url "' + HEARTBEAT_URL + '" --once';
      revealHtml = '<div class="gpu-token-reveal">' +
        '<p><strong>Copy this reporter key now — it will not be shown again.</strong></p>' +
        BOLD.copyBoxHtml(snippet) +
      '</div>';
    }

    var listHtml = '<p class="proj-empty">Loading keys&hellip;</p>';
    if (keysError) {
      listHtml = '<p class="ev-error">' + esc(keysError) + '</p>';
    } else if (keysList) {
      if (!keysList.length) {
        listHtml = '<p class="proj-empty">No reporter keys created yet.</p>';
      } else {
        listHtml = '<ul class="gpu-keys-list">' + keysList.map(function(k){
          var scope = k.serverId ? 'Server: ' + k.serverId : 'Any server';
          var used = k.lastUsedAt ? 'Last used ' + M.formatAge(Date.now() - k.lastUsedAt) + ' ago' : 'Never used';
          return '<li class="' + (k.revoked ? 'is-revoked' : '') + '">' +
            '<div><strong>' + esc(k.label) + '</strong> · <code>' + esc(k.prefix) + '…</code> · ' + esc(scope) + ' · ' + esc(used) +
            (k.revoked ? ' · <em>Revoked</em>' : '') + '</div>' +
            (k.revoked ? '' : '<button type="button" class="btn-text is-danger gk-revoke" data-id="' + esc(k.id) + '">Revoke</button>') +
          '</li>';
        }).join('') + '</ul>';
      }
    }

    keysPanel.innerHTML = '<div class="gpu-keys-box">' +
      '<div class="gpu-keys-head"><h2>Reporter keys &amp; setup</h2><button type="button" class="btn-text gk-close">Close</button></div>' +
      '<p class="event-form-hint">Run <code>scripts/gpu-report.py</code> via cron (every minute) or systemd on each GPU host to push live nvidia-smi telemetry to <code>' + esc(HEARTBEAT_URL) + '</code>.</p>' +
      revealHtml +
      '<div class="gpu-form-grid">' +
        '<label>Key label<input type="text" class="gk-label no-tags" maxlength="80" placeholder="e.g. UCL cluster or bold-h100-01"></label>' +
        '<label>Scope<select class="gk-scope">' + serverOpts + '</select></label>' +
      '</div>' +
      '<div class="event-form-actions" style="margin-top:10px">' +
        '<button type="button" class="btn btn-primary gk-create"' + (keysBusy ? ' disabled' : '') + '>Generate reporter key</button>' +
      '</div>' +
      listHtml +
    '</div>';
    if (keep) {
      var lab = keysPanel.querySelector('.gk-label'), sc = keysPanel.querySelector('.gk-scope');
      if (lab) lab.value = keep.label;
      if (sc && keep.scope && sc.querySelector('option[value="' + CSS.escape(keep.scope) + '"]')) sc.value = keep.scope;
    }
  }

  function loadKeys(){
    if (!mayEdit()) return;
    keysError = '';
    callToken({ action: 'list' }).then(function(r){
      keysList = r.tokens || [];
      renderKeysPanel();
    }).catch(function(e){
      keysError = errText(e, 'Could not load reporter keys.');
      renderKeysPanel();
    });
  }

  function keyClick(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('gpu-keys-open') || t.classList.contains('gk-close')) {
      keysOpen = !keysOpen; if (!keysOpen) createdToken = null;
      renderKeysPanel(); if (keysOpen && keysList === null) loadKeys();
    } else if (t.classList.contains('gk-create') && !keysBusy) {
      var label = keysPanel.querySelector('.gk-label').value.trim(), serverId = keysPanel.querySelector('.gk-scope').value;
      if (!label) { keysError = 'Give the reporter key a label first.'; renderKeysPanel(); return; }
      keysBusy = true; keysError = ''; renderKeysPanel();
      callToken({ action: 'create', label: label, serverId: serverId }).then(function(r){ keysBusy = false; createdToken = r; keysResetForm = true; loadKeys(); },
        function(err){ keysBusy = false; keysError = errText(err, 'Could not generate reporter key.'); renderKeysPanel(); });
    } else if (t.classList.contains('gk-revoke') && !keysBusy) {
      var id = t.getAttribute('data-id');
      BOLD.confirmAlways({ title: 'Revoke this reporter key?', go: 'Revoke', effects: ['Servers using it stop reporting'] }).then(function(ok){
        if (!ok) return;
        keysBusy = true;
        callToken({ action: 'revoke', id: id }).then(function(){ keysBusy = false; loadKeys(); }, function(err){ keysBusy = false; keysError = errText(err, 'Could not revoke key.'); renderKeysPanel(); });
      });
    }
  }

  // ---------- one server's page ----------
  var tick = null, form = false, busy = false, drawnFor = '';
  function manualHtml(e){
    var n = e.server.expectedGpus || 1;
    return '<div class="event-form gpu-form" data-draft-scope="gpu-manual:' + esc(e.id) + '"><p class="event-form-head">Manual status</p><p class="event-form-hint">For one that doesn’t run the reporter yet: its next heartbeat replaces this.</p>' +
      '<div class="gpu-form-grid"><label>It is<select class="gm-state"><option value="ok"' + (e.status !== 'offline' ? ' selected' : '') + '>Online</option><option value="error"' + (e.status === 'offline' ? ' selected' : '') + '>Offline</option></select></label>' +
      '<label>Free GPUs (of ' + n + ')<input type="number" class="gm-free" min="0" max="' + n + '" value="' + Math.min(n, Math.max(0, e.online ? e.gpusFree : n)) + '"></label></div>' +
      '<label>Why it’s offline (optional)<input type="text" class="gm-note no-tags" maxlength="300" value="' + esc((e.server.telemetry || {}).error || '') + '"></label>' +
      '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save gm-save">Update its status</button><button type="button" class="ev-cancel gm-cancel">Cancel</button></div></div>';
  }
  function live(slot, x){
    var draw = function(){
      if (!slot.isConnected || slot.hidden || (form && slot.querySelector('.gpu-form'))) return;
      var e = evaluate(x, x.id), off = mayEdit() ? '' : ' disabled title="' + esc(BOLD.cannotReason('gpu-servers', 'edit')) + '"', m = metricsOf(e);
      var html = '<div class="proj-group"><h3>Now</h3><p class="gpu-reason' + (e.tone === 'danger' ? ' is-danger' : e.tone === 'warn' ? ' is-warn' : '') + '"><span class="gpu-badge is-' + e.tone + '"><span class="gpu-dot is-' + e.tone + '" aria-hidden="true"></span>' + esc(e.label) + '</span> ' + esc(e.reasons.join(' · ')) + '</p>' +
        '<div class="gpu-metrics">' + m.join('') + '</div>' + (e.online ? gpuStripHtml(e) : '') + detailsBodyHtml(e, true) +
        (form ? manualHtml(e) : '<div class="gpu-controls"><button type="button" class="btn-text gm-open"' + off + '>Manual status</button><button type="button" class="btn-text gm-maint"' + off + '>' + (x.maintenance ? 'End maintenance' : 'Start maintenance') + '</button></div><p class="ev-error" hidden></p>') + '</div>';
      if (html !== drawnFor) { drawnFor = html; slot.innerHTML = html; }
    };
    var fail = function(err){ busy = false; console.error('[BOLD GPU servers] changing its status failed', err); var p = slot.querySelector('.ev-error'); if (p) { p.textContent = BoldLists.whyNot(err, 'Couldn’t save it. Try again.'); p.hidden = false; } };
    slot.onclick = function(ev){
      var t = ev.target.closest('button');
      if (!t || t.disabled || busy) return;
      if (t.classList.contains('gm-open')) { form = true; drawnFor = ''; draw(); }
      else if (t.classList.contains('gm-cancel')) { form = false; slot.innerHTML = drawnFor = ''; draw(); }
      else if (t.classList.contains('gm-save')) {
        busy = true;
        BoldLists.call({ action: 'act', act: 'status', store: 'gpuServers', id: x.id, state: slot.querySelector('.gm-state').value, free: slot.querySelector('.gm-free').value, note: slot.querySelector('.gm-note').value })
          .then(function(){ busy = false; form = false; slot.innerHTML = drawnFor = ''; draw(); }, fail);
      } else if (t.classList.contains('gm-maint')) {
        if (!x.maintenance) { location.hash = '#edit'; return; }   // its form, with the note to write
        var f = BoldCollections.get('gpu-servers'), after = {};
        f.asked.forEach(function(q){ after[q.key] = x[q.key]; });
        busy = true;
        BoldLists.call({ action: 'save', store: 'gpuServers', id: x.id, after: Object.assign(after, { maintenance: false, maintenanceNote: '' }), note: 'Maintenance over' }).then(function(){ busy = false; }, fail);
      }
    };
    if (tick) clearInterval(tick);
    tick = setInterval(draw, 15000); draw();
  }

  var ticking = null;
  BoldLists.extend('gpu-servers', {
    above: above,
    loaded: function(db, rows, redraw){ if (!ticking) ticking = setInterval(redraw, 15000); },
    inTab: function(row, tab){
      var e = evaluate(row.data, row.id);
      return tab === 'issues' ? e.isIssue : tab === 'available' ? e.online && e.gpusFree > 0 : tab === 'overloaded' ? e.status === 'overloaded' : ['offline', 'fault', 'awaiting'].indexOf(e.status) >= 0;
    },
    // The ones that need someone first, as the model sorts them.
    order: function(rows){ var by = {}; rows.forEach(function(r){ by[r.id] = r; }); return M.sortServers(rows.map(function(r){ return evaluate(r.data, r.id); })).map(function(e){ return by[e.id]; }); },
    choice: function(field, value, rows){
      if (field !== 'gpuModel') return value;
      var m = M.summarizeFleet(rows.map(function(r){ return evaluate(r.data, r.id); })).byModel.filter(function(x){ return x.model === value; })[0];
      return m ? value + ' (' + m.free + '/' + m.total + ' free)' : value;
    },
    listClass: 'is-live',
    head: function(view){ return view === 'list' ? '<li class="gpu-line-head" aria-hidden="true"><span>Server</span><span>Model</span><span>GPUs</span><span>Free</span><span>VRAM free</span><span>Heartbeat</span></li>' : ''; },
    row: function(row, view){
      var e = evaluate(row.data, row.id);
      return '<li id="' + esc(row.id) + '" data-monitor="gpu:' + esc(row.id) + '"' + (view === 'grid' ? ' class="is-' + e.tone + '"' : '') + '>' + (view === 'grid' ? serverRowHtml(e) : serverLineHtml(e)) + '</li>';
    },
    open: function(id){ openIds[id] = true; },
    sections: [{ id: 'now', title: 'Now', first: true, draw: function(slot, x){ live(slot, x); } }],
  });
})();
