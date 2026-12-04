// GPU servers monitoring page (gpu-servers.html): combines the GitHub-PR-managed
// server catalog (src/_data/gpuServers.json) with live nvidia-smi telemetry pushed
// into Firestore `gpuServers/{id}` by the `gpuHeartbeat` Cloud Function.
// Server inventory cannot be edited in the browser (PRs only); BOLD-exec (PIs and
// admins) can generate and revoke reporter keys for `scripts/gpu-report.py`.
(function(){
  'use strict';
  var main = document.getElementById('gpuServers');
  if (!main || !BOLD.getAuth() || !window.BoldGpuServers) return;
  var esc = BOLD.escapeHtml;
  var M = window.BoldGpuServers;
  var el = function(id){ return document.getElementById(id); };
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }

  var VIEW_KEY = 'boldGpuServers:view';
  var HEARTBEAT_URL = 'https://europe-west2-' + ((window.BOLD_CONFIG && window.BOLD_CONFIG.projectId) || 'bold-d7ff2') + '.cloudfunctions.net/gpuHeartbeat';
  var callToken = function(data){
    return firebase.app().functions('europe-west2').httpsCallable('gpuServerToken')(data).then(function(r){ return r.data; });
  };

  var catalog = [];
  try {
    var dataEl = el('gpuData');
    catalog = dataEl ? JSON.parse(dataEl.textContent || '[]') : [];
    if (!Array.isArray(catalog)) catalog = [];
  } catch (e){ catalog = []; }

  var telemetryById = {}, telemetryReady = false, canManageKeys = false, unsub = null, tickTimer = null;
  var activeTab = 'all', q = '', modelFilter = '';
  var keysOpen = false, keysList = null, keysError = '', createdToken = null, keysBusy = false;

  var msg = el('gpuMsg'), views = el('gpuViews'), listEl = el('gpuList');
  var keysPanel = el('gpuKeysPanel'), modelsEl = el('gpuModels'), keysBtn = el('gpuKeysBtn');
  var searchInput = el('gpuSearch'), modelSelect = el('gpuModelFilter'), clearBtn = el('gpuClear');
  var issuesCard = el('sumIssuesCard');
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));

  function keyDeniedReason(){
    return BOLD.cannotReason ? BOLD.cannotReason('gpu-servers', 'edit') : 'Only BOLD-exec (PIs and admins) can manage reporter keys.';
  }

  function errText(e, fallback){
    return e && e.message && e.code !== 'permission-denied' ? e.message : fallback;
  }

  function renderMarkdown(text){
    if (!text) return '';
    if (window.BoldMarkdown && window.BoldMarkdown.render) return window.BoldMarkdown.render(text);
    return '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }

  function mergedServers(){
    return catalog.map(function(s){
      var live = telemetryById[s.id];
      return live && live.telemetry ? Object.assign({}, s, { telemetry: live.telemetry }) : s;
    });
  }

  function evaluateAll(){
    var now = Date.now();
    return mergedServers().map(function(s){ return M.evaluateServer(s, now); });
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

    if (fleet.byModel.length) {
      modelsEl.hidden = false;
      modelsEl.innerHTML = fleet.byModel.map(function(m){
        var on = modelFilter.toLowerCase() === m.model.toLowerCase();
        return '<button type="button" class="gpu-model-chip' + (on ? ' is-active' : '') + '" data-model="' + esc(m.model) + '">' +
          '<span>' + esc(m.model) + '</span><strong>' + m.free + '/' + m.total + ' free</strong></button>';
      }).join('');
    } else {
      modelsEl.hidden = true;
      modelsEl.innerHTML = '';
    }

    var opts = '<option value="">All GPU models</option>' + fleet.byModel.map(function(m){
      var sel = modelFilter.toLowerCase() === m.model.toLowerCase() ? ' selected' : '';
      return '<option value="' + esc(m.model) + '"' + sel + '>' + esc(m.model) + ' (' + m.free + '/' + m.total + ' free)</option>';
    }).join('');
    if (modelSelect.innerHTML !== opts) modelSelect.innerHTML = opts;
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
    var s = e.server;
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
      body += '<div class="gpu-notes-body md-desc">' + renderMarkdown(s.notes) + '</div>';
    }
    return '<details class="gpu-details"><summary>Details</summary><div class="gpu-details-body">' + body + '</div></details>';
  }

  function serverRowHtml(e){
    var s = e.server;
    var sub = [esc(e.gpuModel) + ' × ' + e.gpusTotal];
    if (s.location) sub.push(esc(s.location));
    if (s.hostname) sub.push('<code>' + esc(s.hostname) + '</code>');
    sub.push('id: <code>' + esc(e.id) + '</code>');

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
      ? 'Heartbeat ' + M.formatAge(e.ageMs) + ' ago'
      : 'No heartbeat yet';
    metrics.push('<span class="gpu-metric">' + esc(seen) + '</span>');

    var reasonClass = e.tone === 'danger' ? ' is-danger' : (e.status === 'overloaded' || e.status === 'awaiting' ? ' is-warn' : '');

    return '<div class="gpu-body">' +
      '<div class="gpu-row-head">' +
        '<div class="gpu-title-wrap">' +
          '<div class="gpu-name">' + esc(e.name) + '</div>' +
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

  function renderKeysPanel(){
    if (!keysOpen || !canManageKeys) {
      keysPanel.hidden = true;
      keysPanel.innerHTML = '';
      return;
    }
    keysPanel.hidden = false;
    var serverOpts = '<option value="">Any server (cluster key)</option>' +
      catalog.slice().sort(function(a, b){ return String(a.name).localeCompare(String(b.name)); }).map(function(s){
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
        '<label>Key label<input type="text" class="gk-label no-tags" maxlength="80" placeholder="e.g. FLAIR Cluster or nscale-node-01"></label>' +
        '<label>Scope<select class="gk-scope">' + serverOpts + '</select></label>' +
      '</div>' +
      '<div class="event-form-actions" style="margin-top:10px">' +
        '<button type="button" class="btn btn-primary gk-create"' + (keysBusy ? ' disabled' : '') + '>Generate reporter key</button>' +
      '</div>' +
      listHtml +
    '</div>';
  }

  function loadKeys(){
    if (!canManageKeys) return;
    keysError = '';
    callToken({ action: 'list' }).then(function(r){
      keysList = r.tokens || [];
      renderKeysPanel();
    }).catch(function(e){
      keysError = errText(e, 'Could not load reporter keys.');
      renderKeysPanel();
    });
  }

  function render(){
    keysBtn.disabled = !canManageKeys;
    keysBtn.title = canManageKeys ? '' : keyDeniedReason();
    renderKeysPanel();

    if (!telemetryReady && !catalog.length) {
      msg.hidden = false;
      msg.innerHTML = 'Loading&hellip;';
      views.hidden = true;
      return;
    }

    var evaluated = evaluateAll();
    var fleet = M.summarizeFleet(evaluated);
    updateSummary(fleet);

    var byFilter = M.filterServers(evaluated, { tab: 'all', model: modelFilter, query: q });
    el('cntAll').textContent = byFilter.length || (q || modelFilter ? '0' : '');
    el('cntIssues').textContent = byFilter.filter(function(e){ return e.isIssue; }).length || (q || modelFilter ? '0' : '');
    el('cntAvailable').textContent = byFilter.filter(function(e){ return e.online && e.gpusFree > 0; }).length || (q || modelFilter ? '0' : '');
    el('cntOverloaded').textContent = byFilter.filter(function(e){ return e.status === 'overloaded'; }).length || (q || modelFilter ? '0' : '');
    el('cntOffline').textContent = byFilter.filter(function(e){ return e.status === 'offline' || e.status === 'fault' || e.status === 'awaiting'; }).length || (q || modelFilter ? '0' : '');
    clearBtn.hidden = !(q || modelFilter);

    if (!catalog.length) {
      msg.hidden = false;
      msg.textContent = 'No GPU servers configured in src/_data/gpuServers.json yet.';
      views.hidden = true;
      listEl.innerHTML = '';
      return;
    }

    var shown = M.filterServers(evaluated, { tab: activeTab, model: modelFilter, query: q });
    msg.hidden = true;
    views.hidden = false;
    if (!shown.length) {
      var empty = q || modelFilter
        ? 'No servers match these filters.'
        : activeTab === 'issues' ? 'No offline or overloaded servers.'
        : 'No servers in this view.';
      listEl.innerHTML = '<li class="proj-none"><p class="proj-empty">' + esc(empty) + '</p></li>';
      return;
    }

    listEl.innerHTML = shown.map(function(e){
      return '<li id="' + esc(e.id) + '" class="is-' + e.tone + '">' + serverRowHtml(e) + '</li>';
    }).join('');
  }

  /* ---------- tabs & filters ---------- */
  function setTab(tab){
    var valid = ['all', 'issues', 'available', 'overloaded', 'offline'];
    if (valid.indexOf(tab) === -1) tab = 'all';
    activeTab = tab;
    tabs.forEach(function(t){
      var on = t.getAttribute('data-tab') === tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    render();
  }

  tabs.forEach(function(t, i){
    t.addEventListener('click', function(){
      var tab = t.getAttribute('data-tab');
      BOLD.switchTab('.tabs', main, function(){ setTab(tab); });
      history.replaceState(null, '', tab === 'all' ? location.pathname : '#' + tab);
    });
    t.addEventListener('keydown', function(e){
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      var next = tabs[(i + d + tabs.length) % tabs.length];
      next.click(); next.focus(); e.preventDefault();
    });
  });

  issuesCard.addEventListener('click', function(){
    var next = activeTab === 'issues' ? 'all' : 'issues';
    setTab(next);
    history.replaceState(null, '', next === 'all' ? location.pathname : '#' + next);
  });

  modelsEl.addEventListener('click', function(e){
    var chip = e.target.closest && e.target.closest('.gpu-model-chip');
    if (!chip) return;
    var m = chip.getAttribute('data-model');
    modelFilter = modelFilter.toLowerCase() === m.toLowerCase() ? '' : m;
    modelSelect.value = modelFilter;
    render();
  });

  searchInput.addEventListener('input', function(){ q = searchInput.value.trim(); render(); });
  modelSelect.addEventListener('change', function(){ modelFilter = modelSelect.value; render(); });
  clearBtn.addEventListener('click', function(){
    q = ''; modelFilter = '';
    searchInput.value = ''; modelSelect.value = '';
    render();
  });

  /* ---------- view toggle ---------- */
  function setView(view){
    if (view !== 'grid') view = 'list';
    views.setAttribute('data-view', view);
    Array.prototype.forEach.call(main.querySelectorAll('.view-btn'), function(b){
      b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
    });
    try { localStorage.setItem(VIEW_KEY, view); } catch (e){}
  }
  Array.prototype.forEach.call(main.querySelectorAll('.view-btn'), function(b){
    b.addEventListener('click', function(){ setView(b.getAttribute('data-view')); });
  });
  try { setView(localStorage.getItem(VIEW_KEY)); } catch (e){}

  /* ---------- reporter keys handlers ---------- */
  keysBtn.addEventListener('click', function(){
    if (!canManageKeys) return;
    keysOpen = !keysOpen;
    if (!keysOpen) createdToken = null;
    renderKeysPanel();
    if (keysOpen && keysList === null) loadKeys();
  });

  main.addEventListener('click', function(e){
    var t = e.target;
    if (t.closest && t.closest('.gk-close')) { keysOpen = false; createdToken = null; renderKeysPanel(); return; }
    if (t.closest && t.closest('.gk-create')) {
      if (keysBusy) return;
      var labelEl = keysPanel.querySelector('.gk-label');
      var scopeEl = keysPanel.querySelector('.gk-scope');
      var label = labelEl ? labelEl.value.trim() : '';
      var serverId = scopeEl ? scopeEl.value : '';
      if (!label) { keysError = 'Give the reporter key a label first.'; renderKeysPanel(); return; }
      keysBusy = true; keysError = ''; renderKeysPanel();
      callToken({ action: 'create', label: label, serverId: serverId }).then(function(r){
        keysBusy = false;
        createdToken = r;
        loadKeys();
      }).catch(function(err){
        keysBusy = false;
        keysError = errText(err, 'Could not generate reporter key.');
        renderKeysPanel();
      });
      return;
    }
    var revBtn = t.closest && t.closest('.gk-revoke');
    if (revBtn) {
      if (keysBusy || !confirm('Revoke this reporter key? Servers using it will stop reporting.')) return;
      keysBusy = true;
      callToken({ action: 'revoke', id: revBtn.getAttribute('data-id') }).then(function(){
        keysBusy = false;
        loadKeys();
      }).catch(function(err){
        keysBusy = false;
        keysError = errText(err, 'Could not revoke key.');
        renderKeysPanel();
      });
    }
  });

  /* ---------- live telemetry watch ---------- */
  var initialHash = (location.hash || '').slice(1);
  if (['issues', 'available', 'overloaded', 'offline'].indexOf(initialHash) !== -1) setTab(initialHash);

  function startWatch(){
    if (unsub) { unsub(); unsub = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    telemetryById = {}; telemetryReady = false;
    render();
    unsub = db.collection('gpuServers').onSnapshot(function(snap){
      var map = {};
      snap.docs.forEach(function(d){ map[d.id] = d.data(); });
      telemetryById = map;
      telemetryReady = true;
      render();
      if (initialHash && ['all', 'issues', 'available', 'overloaded', 'offline'].indexOf(initialHash) === -1) {
        var node = document.getElementById(initialHash);
        if (node) node.scrollIntoView({ block: 'center' });
        initialHash = '';
      }
    }, function(err){
      console.warn('[BOLD GPU servers] telemetry unavailable', err);
      telemetryReady = true;
      render();
    });
    tickTimer = setInterval(function(){ render(); }, 15000);
  }

  BOLD.onAccess(function(){
    canManageKeys = BOLD.can('gpu-servers', 'edit');
    if (!canManageKeys) { keysOpen = false; createdToken = null; }
    render();
  });

  BOLD.onUser(function(user){
    if (!user) {
      if (unsub) { unsub(); unsub = null; }
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      telemetryById = {}; telemetryReady = false; canManageKeys = false; keysOpen = false;
      msg.hidden = false; msg.textContent = 'Sign in to see GPU servers.';
      views.hidden = true;
      return;
    }
    startWatch();
  });
})();
