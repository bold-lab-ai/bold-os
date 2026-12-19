// GPU servers monitoring page (gpu-servers.html): displays live status, free GPUs,
// VRAM capacity, per-GPU telemetry, and offline/overload detection for every GPU server.
// Its Who can do what row decides who views it and who manages servers and reporter keys
// (Who can do what: area 'gpu-servers'). The servers are one of the shared lists (functions/collections.js): in the side menu
// under Compute, added on probation (lists.js), each with its page, gpu-server.html?id=<id>, this script on that one alone.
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
  var USER_KEY = 'boldGpuServers:user';
  var HEARTBEAT_URL = 'https://europe-west2-' + ((window.BOLD_CONFIG && window.BOLD_CONFIG.projectId) || 'bold-d7ff2') + '.cloudfunctions.net/gpuHeartbeat';
  var callToken = function(data){
    return firebase.app().functions('europe-west2').httpsCallable('gpuServerToken')(data).then(function(r){ return r.data; });
  };

  // The one server this page is about (gpu-server.html), or ''.
  var only = main.classList.contains('is-one') ? new URLSearchParams(location.search).get('id') || '-' : '';
  var was = null;   // one someone objected to, to fix and add again (?again=)
  var clusters = [], toCluster = new URLSearchParams(location.search).get('cluster') || '';   // the clusters a server can be in; ?cluster=<id>#new adds one to it
  var rawServers = null, me = null, canEdit = false, unsub = null, tickTimer = null, busy = false;
  var activeTab = 'all', q = '', modelFilter = '', clusterFilter = (!only && location.hash !== '#new') ? toCluster : '', tierFilter = '';
  var myUser = '', onlyMyJobs = false;
  try { myUser = (localStorage.getItem(USER_KEY) || '').trim(); } catch (e){}
  var openIds = {};        // servers expanded in the List view
  var editingId = null;     // null | 'new' | '<serverId>' | 'manual:<serverId>'
  var keysResetForm = false, keysOpen = false, keysList = null, keysError = '', createdToken = null, keysBusy = false;

  var msg = el('gpuMsg'), views = el('gpuViews'), listEl = el('gpuList'), jobsView = el('gpuJobsView');
  var formSlot = el('gpuForm'), keysPanel = el('gpuKeysPanel');
  var addBtn = el('gpuNewBtn'), keysBtn = el('gpuKeysBtn');
  var searchInput = el('gpuSearch'), clusterSelect = el('gpuClusterFilter'), tierSelect = el('gpuTierFilter');
  var modelSelect = el('gpuModelFilter'), myUserInput = el('gpuMyUser'), clearBtn = el('gpuClear');
  var issuesCard = el('sumIssuesCard');
  var tabs = Array.prototype.slice.call(main.querySelectorAll('.tab'));
  if (myUserInput && myUser) myUserInput.value = myUser;

  function editDeniedReason(){
    return BOLD.cannotReason ? BOLD.cannotReason('gpu-servers', 'edit') : 'Needs GPU servers’ Edit (BOLDiquette › Who can do what).';
  }

  function errText(e, fallback){
    return e && e.message && e.code !== 'permission-denied' ? e.message : fallback;
  }

  function renderMarkdown(text){
    if (!text) return '';
    if (window.BoldMarkdown && window.BoldMarkdown.render) return window.BoldMarkdown.render(text);
    return '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }

  function evaluateAll(){
    var now = Date.now();
    return (rawServers || []).map(function(s){ return M.evaluateServer(s, now); });
  }

  function shQuote(s){ return "'" + String(s || '').replace(/'/g, "'\\''") + "'"; }
  function sshHostOf(s){ return (s && (s.hostname || s.id)) || ''; }
  function isMineUser(u){ return !!(myUser && u && String(u).toLowerCase() === myUser.toLowerCase()); }
  function gpuHasMine(g){ return !!(myUser && M.gpuJobs(g).some(function(j){ return isMineUser(j.user); })); }
  function clusterTitleOf(id){
    if (!id) return '';
    var c = clusters.filter(function(x){ return x.id === id; })[0];
    return (c && c.title) || id;
  }
  function copyBtnHtml(label, cmd, cls){
    return '<button type="button" class="gpu-copy-btn' + (cls ? ' ' + cls : '') + '" data-copy="' + esc(cmd) + '" title="' + esc(cmd) + '">' + esc(label) + '</button>';
  }
  function jobCommandsHtml(job){
    var host = job.hostname || job.serverId;
    if (!host) return '—';
    if (job.isBare || !job.container) {
      return '<span class="gpu-cmds">' + copyBtnHtml('SSH', 'ssh ' + host) + '</span>';
    }
    var cname = shQuote(job.container);
    var logsCmd = 'ssh ' + host + ' "docker logs --follow ' + cname + '"';
    var execCmd = 'ssh -t ' + host + ' "docker exec -it ' + cname + ' bash"';
    var stopCmd = 'ssh ' + host + ' "docker stop ' + cname + '"';
    return '<span class="gpu-cmds">' +
      copyBtnHtml('Logs', logsCmd) +
      copyBtnHtml('Shell', execCmd) +
      copyBtnHtml('Stop', stopCmd, 'is-danger') +
    '</span>';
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

    var opts = '<option value="">All GPU models</option>' + fleet.byModel.map(function(m){
      var sel = modelFilter.toLowerCase() === m.model.toLowerCase() ? ' selected' : '';
      return '<option value="' + esc(m.model) + '"' + sel + '>' + esc(m.model) + ' (' + m.free + '/' + m.total + ' free)</option>';
    }).join('');
    if (modelSelect.innerHTML !== opts) modelSelect.innerHTML = opts;

    if (clusterSelect) {
      var hasClusters = fleet.byCluster && fleet.byCluster.length > 0;
      clusterSelect.hidden = !hasClusters && !clusterFilter;
      var copts = '<option value="">All clusters</option>' + (fleet.byCluster || []).map(function(c){
        var sel = clusterFilter.toLowerCase() === c.cluster.toLowerCase() ? ' selected' : '';
        return '<option value="' + esc(c.cluster) + '"' + sel + '>' + esc(clusterTitleOf(c.cluster)) + ' (' + c.free + '/' + c.total + ' free)</option>';
      }).join('');
      if (clusterSelect.innerHTML !== copts) clusterSelect.innerHTML = copts;
    }

    if (tierSelect) {
      var hasTiers = fleet.byTier && fleet.byTier.length > 0;
      tierSelect.hidden = !hasTiers && !tierFilter;
      var topts = '<option value="">All tiers</option>' + (fleet.byTier || []).map(function(t){
        var sel = tierFilter.toLowerCase() === t.tier.toLowerCase() ? ' selected' : '';
        return '<option value="' + esc(t.tier) + '"' + sel + '>' + esc(t.tier) + ' (' + t.free + '/' + t.total + ' free)</option>';
      }).join('');
      if (tierSelect.innerHTML !== topts) tierSelect.innerHTML = topts;
    }
  }

  function gpuJobSummaryText(g){
    var jobs = M.gpuJobs(g);
    if (!jobs.length) {
      var n = M.gpuProcessCount(g);
      return n ? n + ' job' + (n === 1 ? '' : 's') : '';
    }
    return jobs.map(function(j){
      var who = j.user || ('pid ' + j.pid);
      var what = j.container || 'bare';
      var up = M.stripAgo(j.uptime);
      return who + ' (' + what + (up ? ', ' + up : '') + ')';
    }).join('; ');
  }

  function gpuStripHtml(e){
    if (!e.gpus.length) return '';
    return '<div class="gpu-strip" aria-label="Per-GPU utilization">' + e.gpus.map(function(g){
      var pct = Math.round(M.gpuMemPct(g));
      var util = Math.round(Number(g.utilPct || 0));
      var tone = M.gpuTone(g, e.overloadPct);
      var mine = gpuHasMine(g);
      var fill = Math.max(pct, util);
      var jobTxt = gpuJobSummaryText(g);
      var tip = 'GPU ' + g.index + (g.name ? ' · ' + g.name : '') +
        ' · Util ' + util + '% · VRAM ' + M.formatGb((g.memUsedMb || 0) / 1024) + '/' + M.formatGb((g.memTotalMb || 0) / 1024) +
        (g.tempC ? ' · ' + g.tempC + '°C' : '') +
        (jobTxt ? ' · ' + jobTxt : '');
      return '<div class="gpu-tile is-' + tone + (mine ? ' is-mine' : '') + '" title="' + esc(tip) + '">' +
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

  function gpuJobsCellHtml(g){
    var jobs = M.gpuJobs(g);
    if (!jobs.length) {
      var n = M.gpuProcessCount(g);
      return n ? esc(n + ' process' + (n === 1 ? '' : 'es')) : '—';
    }
    return jobs.map(function(j){
      var who = j.user || ('pid ' + j.pid);
      var what = j.container || 'bare';
      var up = M.stripAgo(j.uptime);
      var mem = j.memMb ? M.formatGb(j.memMb / 1024) : '';
      var meta = [what, up, mem].filter(Boolean).join(', ');
      return '<span class="gpu-job-chip' + (isMineUser(j.user) ? ' is-mine' : '') + '"><strong>' + esc(who) + '</strong>' +
        (meta ? ' · ' + esc(meta) : '') + '</span>';
    }).join('');
  }

  function serverJobsHtml(e){
    var jobs = M.aggregateJobs([e]);
    if (!jobs.length) return '';
    return '<div class="gpu-jobs-sub">' +
      '<p class="gpu-jobs-sub-head">Active jobs (' + jobs.length + ')</p>' +
      '<div class="gpu-table-wrap"><table class="gpu-table"><thead><tr>' +
        '<th>Job</th><th>User</th><th>GPUs</th><th>VRAM</th><th>Uptime</th><th>Commands</th>' +
      '</tr></thead><tbody>' + jobs.map(function(j){
        var mineCls = isMineUser(j.user) ? ' class="gpu-job-mine"' : '';
        return '<tr>' +
          '<td' + mineCls + '><code>' + esc(j.label) + '</code></td>' +
          '<td' + mineCls + '>' + esc(j.user || '—') + '</td>' +
          '<td>' + esc(j.gpusLabel || '—') + '</td>' +
          '<td>' + esc(j.totalMemMb ? M.formatGb(j.totalMemMb / 1024) : '—') + '</td>' +
          '<td>' + esc(j.uptime || '—') + '</td>' +
          '<td>' + jobCommandsHtml(j) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function quickLaunchHtml(e){
    if (!e.online || !e.gpusFree) return '';
    var freeIdx = (e.gpus || []).filter(function(g){ return M.isGpuFree(g); }).map(function(g){ return g.index; });
    if (!freeIdx.length) return '';
    var host = sshHostOf(e.server);
    var devFlag = '--gpus "device=' + freeIdx[0] + '"';
    var allDevFlag = freeIdx.length > 1 ? '--gpus "device=' + freeIdx.join(',') + '"' : '';
    var rsyncCmd = host ? 'rsync -az -e ssh ./ ' + host + ':~/project/' : '';
    return '<div class="gpu-quick-launch">' +
      '<span>Free GPUs: <strong>' + esc(M.compactGpuIndices(freeIdx)) + '</strong></span>' +
      copyBtnHtml('Copy 1 GPU flag', devFlag) +
      (allDevFlag ? copyBtnHtml('Copy all (' + freeIdx.length + ')', allDevFlag) : '') +
      (rsyncCmd ? copyBtnHtml('Copy rsync', rsyncCmd) : '') +
      (e.sharedHomeGroup ? '<span class="proj-meta">Shared /home: <code>' + esc(e.sharedHomeGroup) + '</code></span>' : '') +
    '</div>';
  }

  function detailsBodyHtml(e){
    var s = e.server;
    var hasGpus = e.gpus.length > 0;
    var hasHost = !!e.host;
    var hasNotes = !!(s.notes || s.maintenanceNote);
    if (!hasGpus && !hasHost && !hasNotes) return '';

    var body = '';
    if (hasGpus) {
      body += '<div class="gpu-table-wrap"><table class="gpu-table"><thead><tr>' +
        '<th>GPU</th><th>Model</th><th>Util</th><th>VRAM</th><th>Temp</th><th>Power</th><th>Active jobs</th>' +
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
          '<td class="gpu-job-cell">' + gpuJobsCellHtml(g) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
      body += serverJobsHtml(e);
      body += quickLaunchHtml(e);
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
    return body;
  }

  function serverRowHtml(e){
    var s = e.server;
    var sub = [esc(e.gpuModel) + ' × ' + e.gpusTotal];
    if (s.tier) sub.push('<span class="gpu-tier-pill">' + esc(s.tier) + '</span>');
    if (s.cluster) sub.push(esc(clusterTitleOf(s.cluster)));
    if (s.location) sub.push(esc(s.location));
    if (s.hostname) sub.push('<code>' + esc(s.hostname) + '</code>');
    if (s.sharedHomeGroup) sub.push('shared /home: <code>' + esc(s.sharedHomeGroup) + '</code>');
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
      ? (e.source === 'manual' ? 'Manual update ' : 'Heartbeat ') + M.formatAge(e.ageMs) + ' ago'
      : 'No heartbeat yet';
    metrics.push('<span class="gpu-metric">' + esc(seen) + '</span>');

    var reasonClass = e.tone === 'danger' ? ' is-danger' : (e.status === 'overloaded' || e.status === 'awaiting' ? ' is-warn' : '');

    return '<div class="gpu-body">' +
      '<div class="gpu-row-head">' +
        '<div class="gpu-title-wrap">' +
          '<div class="gpu-name">' + (only ? esc(e.name) : '<a href="gpu-server.html?id=' + encodeURIComponent(e.id) + '">' + esc(e.name) + '</a>' + probationBadge(e)) + '</div>' +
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
    '</div>' +
    controlsHtml(e);
  }

  function probationBadge(e){ return BoldCollections.onProbation(e.server, Date.now()) ? ' <span class="badge">On probation</span>' : ''; }
  function controlsHtml(e){
    var s = e.server;
    var dis = canEdit ? '' : ' disabled title="' + esc(editDeniedReason()) + '"';
    return '<div class="gpu-controls">' + (only ? '' : '<a class="btn-text" href="gpu-server.html?id=' + encodeURIComponent(e.id) + '">Its page</a>') +
      '<button type="button" class="btn-text gpu-edit" data-id="' + esc(e.id) + '"' + dis + '>Edit</button>' +
      '<button type="button" class="btn-text gpu-manual" data-id="' + esc(e.id) + '"' + dis + '>Manual status</button>' +
      '<button type="button" class="btn-text gpu-maint" data-id="' + esc(e.id) + '"' + dis + '>' + (s.maintenance ? 'End maintenance' : 'Maintenance') + '</button>' +
      '<button type="button" class="btn-text is-danger gpu-remove" data-id="' + esc(e.id) + '"' + dis + '>Remove</button>' +
    '</div>';
  }

  // List view: one line per server for the whole fleet at a glance (status, a square per GPU,
  // free GPUs and VRAM, last heartbeat); a click opens the rest.
  function gpuCellsHtml(e){
    var cells = e.online && e.gpus.length
      ? e.gpus.map(function(g){
          var tone = M.gpuTone(g, e.overloadPct);
          var mine = gpuHasMine(g);
          var jobTxt = gpuJobSummaryText(g);
          var tip = 'GPU ' + g.index + ' · ' + (tone === 'free' ? 'free' : Math.round(Number(g.utilPct || 0)) + '% util, ' + Math.round(M.gpuMemPct(g)) + '% VRAM') + (jobTxt ? ' · ' + jobTxt : '');
          return '<span class="gpu-cell is-' + tone + (mine ? ' is-mine' : '') + '" title="' + esc(tip) + '"></span>';
        })
      : [];
    for (var i = cells.length; i < e.gpusTotal; i++) cells.push('<span class="gpu-cell is-off" title="No data"></span>');
    return '<span class="gpu-cells" aria-hidden="true">' + cells.join('') + '</span>';
  }

  function serverLineHtml(e){
    var seen = e.reportedAt ? M.formatAge(e.ageMs) + ' ago' : '—';
    var reason = e.reasons.join(' · ');
    var tierBadge = e.tier ? ' <span class="gpu-tier-pill">' + esc(e.tier) + '</span>' : '';
    return '<details class="gpu-line is-' + e.tone + '" data-id="' + esc(e.id) + '"' + (openIds[e.id] ? ' open' : '') + '>' +
      '<summary class="gpu-line-sum">' +
        '<span class="gpu-line-name"><span class="gpu-dot is-' + e.tone + '" title="' + esc(e.label + (reason ? ': ' + reason : '')) + '"></span>' +
          '<strong>' + esc(e.name) + '</strong>' + tierBadge + probationBadge(e) + '</span>' +
        '<span class="gpu-line-model">' + esc(e.gpuModel) + ' × ' + e.gpusTotal + '</span>' +
        gpuCellsHtml(e) +
        '<span class="gpu-line-num" title="GPUs free">' + (e.online ? e.gpusFree + '/' + e.gpusTotal : '—') + '</span>' +
        '<span class="gpu-line-num" title="VRAM free">' + (e.online && e.vramTotalGb > 0 ? esc(M.formatGb(e.vramFreeGb)) : '—') + '</span>' +
        '<span class="gpu-line-seen" title="Last heartbeat">' + esc(seen) + '</span>' +
      '</summary>' +
      '<div class="gpu-line-body">' +
        '<p class="gpu-reason' + (e.tone === 'danger' ? ' is-danger' : e.tone === 'warn' ? ' is-warn' : '') + '">' +
          '<span class="gpu-badge is-' + e.tone + '">' + esc(e.label) + '</span> ' + esc(reason) + '</p>' +
        '<p class="gpu-sub">' + [e.server.cluster ? esc(clusterTitleOf(e.server.cluster)) : '', e.server.location ? esc(e.server.location) : '', e.server.hostname ? '<code>' + esc(e.server.hostname) + '</code>' : '', e.server.sharedHomeGroup ? 'shared /home: <code>' + esc(e.server.sharedHomeGroup) + '</code>' : '', 'id: <code>' + esc(e.id) + '</code>'].filter(Boolean).join(' · ') + '</p>' +
        detailsBodyHtml(e) +
        controlsHtml(e) +
      '</div>' +
    '</details>';
  }

  function serverFormHtml(s){
    var isEdit = !!s, why = isEdit ? '' : BoldLists.whyHtml();
    if (!isEdit && was) s = Object.assign({ id: was.id }, was.data);
    var scope = ' data-draft-scope="gpu:' + esc(isEdit ? s.id || s.name || '' : 'new') + '"';
    return '<div class="event-form gpu-form"' + scope + '>' +
      '<p class="event-form-head">' + (isEdit ? 'Edit GPU server' : 'Add GPU server') + '</p>' +
      '<div class="gpu-form-grid">' +
        '<label>Server name<input type="text" class="gf-name no-tags" maxlength="80" placeholder="e.g. BOLD H100 Node 01" value="' + esc(s ? s.name : '') + '"></label>' +
        '<label>Server ID (slug)<span class="event-form-hint">' + (isEdit ? 'Used by the reporter script (--server-id).' : 'Lowercase letters, digits, hyphens. Auto-filled if left blank.') + '</span>' +
          '<input type="text" class="gf-id no-tags no-emoji" maxlength="63" spellcheck="false" placeholder="e.g. bold-h100-01" value="' + esc(s ? s.id : '') + '"' + (isEdit ? ' disabled' : '') + '></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>Cluster<select class="gf-cluster"><option value="">None</option>' + clusters.map(function(c){ return '<option value="' + esc(c.id) + '"' + (c.id === (s ? s.cluster : toCluster) ? ' selected' : '') + '>' + esc(c.title) + '</option>'; }).join('') + '</select></label>' +
        '<label>Tier<span class="event-form-hint">Optional group within the cluster (e.g. works, a40, a100, l40s).</span>' +
          '<input type="text" class="gf-tier no-tags no-emoji" maxlength="40" placeholder="e.g. a40" value="' + esc(s ? s.tier || '' : '') + '"></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>GPU model<input type="text" class="gf-model no-tags" maxlength="80" placeholder="e.g. NVIDIA H100 80GB" value="' + esc(s ? s.gpuModel : '') + '"></label>' +
        '<label>Location<input type="text" class="gf-location no-tags" maxlength="120" placeholder="e.g. Oxford" value="' + esc(s ? s.location || '' : '') + '"></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>Expected GPUs<input type="number" class="gf-gpus" min="1" max="64" value="' + esc(String(s ? s.expectedGpus || 8 : 8)) + '"></label>' +
        '<label>VRAM per GPU (GB)<span class="event-form-hint">Optional until first heartbeat arrives.</span>' +
          '<input type="number" class="gf-vram" min="0" max="2048" step="0.1" placeholder="e.g. 80" value="' + esc(s && s.vramPerGpuGb ? String(s.vramPerGpuGb) : '') + '"></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>Hostname / SSH address<input type="text" class="gf-host no-tags no-emoji" maxlength="160" spellcheck="false" placeholder="e.g. gpu01.bold.ucl.ac.uk" value="' + esc(s ? s.hostname || '' : '') + '"></label>' +
        '<label>Shared /home group<span class="event-form-hint">Nodes with the same group share /home so rsync only needs one of them.</span>' +
          '<input type="text" class="gf-home-group no-tags no-emoji" maxlength="60" spellcheck="false" placeholder="e.g. shared-home" value="' + esc(s ? s.sharedHomeGroup || '' : '') + '"></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>Offline after (minutes)<span class="event-form-hint">Flag offline if no heartbeat arrives within this window.</span>' +
          '<input type="number" class="gf-stale" min="1" max="1440" value="' + esc(String(s ? s.staleMinutes || M.DEFAULT_STALE_MINUTES : M.DEFAULT_STALE_MINUTES)) + '"></label>' +
        '<label>Overload threshold (%)<span class="event-form-hint">Flag overloaded when average GPU util or VRAM reaches this %.</span>' +
          '<input type="number" class="gf-overload" min="50" max="100" value="' + esc(String(s ? s.overloadPct || M.DEFAULT_OVERLOAD_PCT : M.DEFAULT_OVERLOAD_PCT)) + '"></label>' +
      '</div>' +
      '<div class="gpu-form-grid">' +
        '<label>Maintenance note<span class="event-form-hint">Optional reason shown when maintenance mode is on.</span>' +
          '<input type="text" class="gf-maint-note no-tags" maxlength="300" placeholder="e.g. Driver upgrade until Friday" value="' + esc(s ? s.maintenanceNote || '' : '') + '"></label>' +
        '<div></div>' +
      '</div>' +
      '<label class="gpu-check"><input type="checkbox" class="gf-maint"' + (s && s.maintenance ? ' checked' : '') + '> Maintenance mode (planned downtime)</label>' +
      '<label>Notes<span class="event-form-hint">Access instructions, Slurm partition, quotas, or quirks (Markdown supported).</span>' +
        '<textarea class="gf-notes md-field no-tags" rows="4" maxlength="5000" data-preview-class="md-desc">' + esc(s ? s.notes || '' : '') + '</textarea></label>' + why +
      '<p class="ev-error" hidden></p>' +
      '<div class="event-form-actions">' +
        '<button type="button" class="ev-save gf-save">' + (isEdit ? 'Save' : 'Add server') + '</button>' +
        '<button type="button" class="gf-cancel">Cancel</button>' +
      '</div>' +
    '</div>';
  }

  function manualFormHtml(s){
    var e = M.evaluateServer(s, Date.now());
    var freeCount = e.online ? e.gpusFree : (s.expectedGpus || 1);
    return '<div class="event-form gpu-form">' +
      '<p class="event-form-head">Manual status update: ' + esc(s.name) + '</p>' +
      '<p class="event-form-hint">Use this for hosts that don’t run the automated reporter script yet. Any subsequent agent heartbeat replaces this snapshot.</p>' +
      '<div class="gpu-form-grid">' +
        '<label>Host state<select class="gm-state">' +
          '<option value="ok"' + (e.status !== 'offline' ? ' selected' : '') + '>Online</option>' +
          '<option value="error"' + (e.status === 'offline' ? ' selected' : '') + '>Offline / Down</option>' +
        '</select></label>' +
        '<label>Free GPUs (of ' + esc(String(s.expectedGpus || 1)) + ')<input type="number" class="gm-free" min="0" max="' + esc(String(s.expectedGpus || 1)) + '" value="' + esc(String(Math.min(s.expectedGpus || 1, Math.max(0, freeCount)))) + '"></label>' +
      '</div>' +
      '<label>Status note (optional)<input type="text" class="gm-note no-tags" maxlength="300" placeholder="e.g. Rebooting after kernel update, or 6 GPUs reserved for eval run" value="' + esc((s.telemetry && s.telemetry.error) || '') + '"></label>' +
      '<p class="ev-error" hidden></p>' +
      '<div class="event-form-actions">' +
        '<button type="button" class="ev-save gm-save" data-id="' + esc(s.id) + '">Update status</button>' +
        '<button type="button" class="gf-cancel">Cancel</button>' +
      '</div>' +
    '</div>';
  }

  function renderKeysPanel(){
    // What's typed in the key form outlives a redraw (a key list loading, an error), until a key is made.
    var oldLabel = keysPanel.querySelector('.gk-label'), oldScope = keysPanel.querySelector('.gk-scope');
    var keep = keysResetForm ? null : { label: oldLabel ? oldLabel.value : '', scope: oldScope ? oldScope.value : '' };
    keysResetForm = false;
    if (!keysOpen || !canEdit) {
      keysPanel.hidden = true;
      keysPanel.innerHTML = '';
      return;
    }
    keysPanel.hidden = false;
    var serverOpts = '<option value="">Any server (cluster key)</option>' +
      (rawServers || []).slice().sort(function(a, b){ return String(a.name).localeCompare(String(b.name)); }).map(function(s){
        return '<option value="' + esc(s.id) + '">' + esc(s.name) + ' (' + esc(s.id) + ')</option>';
      }).join('');

    var revealHtml = '';
    if (createdToken) {
      var sid = createdToken.serverId;
      var snippet = sid
        ? '# Save in ~/.config/bold-gpu-report.env (chmod 600) or export in cron:\n' +
          'export BOLD_GPU_TOKEN="' + createdToken.token + '"\n' +
          'python3 scripts/gpu-report.py --server-id ' + sid + ' --url "' + HEARTBEAT_URL + '" --once'
        : '# Save in ~/.config/bold-gpu-report.env (chmod 600) on a login/head node.\n' +
          'export BOLD_GPU_TOKEN="' + createdToken.token + '"\n' +
          '# Centralized SSH collector (reads registered servers for <cluster-id> from BOLD.OS):\n' +
          'python3 scripts/gpu-report.py --cluster <cluster-id> --url "' + HEARTBEAT_URL + '" --once\n' +
          '# Or single-host mode on one GPU server:\n' +
          'python3 scripts/gpu-report.py --server-id <server-id> --url "' + HEARTBEAT_URL + '" --once';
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
      '<p class="event-form-hint">Run <code>scripts/gpu-report.py</code> via cron (every minute) or systemd either on each GPU host (<code>--server-id</code>) or centrally on a cluster login node (<code>--cluster &lt;id&gt;</code>, which fetches registered hostnames from BOLD.OS and polls them over SSH) to push live telemetry to <code>' + esc(HEARTBEAT_URL) + '</code>.</p>' +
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
    if (!canEdit) return;
    keysError = '';
    callToken({ action: 'list' }).then(function(r){
      keysList = r.tokens || [];
      renderKeysPanel();
    }).catch(function(e){
      keysError = errText(e, 'Could not load reporter keys.');
      renderKeysPanel();
    });
  }

  function renderJobsTab(evaluated){
    if (!jobsView) return;
    var allJobs = M.aggregateJobs(evaluated, { cluster: clusterFilter, tier: tierFilter, query: q });
    var jobs = onlyMyJobs && myUser
      ? allJobs.filter(function(j){ return isMineUser(j.user); })
      : allJobs;
    var mineCount = myUser ? allJobs.filter(function(j){ return isMineUser(j.user); }).length : 0;
    var toggleHtml = myUser
      ? '<label><input type="checkbox" class="gj-mine-only"' + (onlyMyJobs ? ' checked' : '') + '> My jobs only (<code>' + esc(myUser) + '</code>: ' + mineCount + ')</label>'
      : '<span>Enter your Unix username above to highlight or filter your jobs.</span>';
    var tableHtml = jobs.length
      ? '<div class="gpu-table-wrap"><table class="gpu-table"><thead><tr>' +
          '<th>Job</th><th>User</th><th>Server &amp; GPUs</th><th>VRAM</th><th>Uptime</th><th>Commands</th>' +
        '</tr></thead><tbody>' + jobs.map(function(j){
          var mineCls = isMineUser(j.user) ? ' class="gpu-job-mine"' : '';
          var tierTag = j.tier ? ' <span class="gpu-tier-pill">' + esc(j.tier) + '</span>' : '';
          return '<tr>' +
            '<td' + mineCls + '><code>' + esc(j.label) + '</code></td>' +
            '<td' + mineCls + '>' + esc(j.user || '—') + '</td>' +
            '<td><a href="gpu-server.html?id=' + encodeURIComponent(j.serverId) + '">' + esc(j.serverName) + '</a>' + tierTag + ' · GPU ' + esc(j.gpusLabel || '—') + '</td>' +
            '<td>' + esc(j.totalMemMb ? M.formatGb(j.totalMemMb / 1024) : '—') + '</td>' +
            '<td>' + esc(j.uptime || '—') + '</td>' +
            '<td>' + jobCommandsHtml(j) + '</td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="proj-empty">' + (onlyMyJobs && myUser ? 'No running jobs found for ' + esc(myUser) + '.' : 'No active jobs reported right now.') + '</p>';
    jobsView.innerHTML = '<div class="gpu-jobs-bar"><span>' + jobs.length + ' active job' + (jobs.length === 1 ? '' : 's') + '</span>' + toggleHtml + '</div>' + tableHtml;
  }

  // live: a redraw for new telemetry or the clock (not something the viewer did). It updates
  // the summary and counts but leaves an open form, and the reporter keys panel, as they are.
  function render(live){
    addBtn.disabled = keysBtn.disabled = !canEdit;
    addBtn.title = keysBtn.title = canEdit ? '' : editDeniedReason();
    if (!live) renderKeysPanel();

    if (!rawServers) {
      msg.hidden = false;
      msg.innerHTML = 'Loading&hellip;';
      views.hidden = true;
      if (jobsView) jobsView.hidden = true;
      formSlot.innerHTML = '';
      return;
    }

    var evaluated = evaluateAll();
    if (only) { renderOne(evaluated.filter(function(e){ return e.id === only; })[0], live); return; }
    var fleet = M.summarizeFleet(evaluated);
    updateSummary(fleet);

    var filterOpts = { tab: 'all', model: modelFilter, cluster: clusterFilter, tier: tierFilter, query: q };
    var hasFilter = !!(q || modelFilter || clusterFilter || tierFilter);
    var byFilter = M.filterServers(evaluated, filterOpts);
    var jobsFiltered = M.aggregateJobs(evaluated, { cluster: clusterFilter, tier: tierFilter, query: q });
    el('cntAll').textContent = byFilter.length || (hasFilter ? '0' : '');
    el('cntIssues').textContent = byFilter.filter(function(e){ return e.isIssue; }).length || (hasFilter ? '0' : '');
    el('cntAvailable').textContent = byFilter.filter(function(e){ return e.online && e.gpusFree > 0; }).length || (hasFilter ? '0' : '');
    el('cntOverloaded').textContent = byFilter.filter(function(e){ return e.status === 'overloaded'; }).length || (hasFilter ? '0' : '');
    el('cntOffline').textContent = byFilter.filter(function(e){ return e.status === 'offline' || e.status === 'fault' || e.status === 'awaiting'; }).length || (hasFilter ? '0' : '');
    if (el('cntJobs')) el('cntJobs').textContent = jobsFiltered.length || (hasFilter ? '0' : '');
    clearBtn.hidden = !hasFilter;

    if (live && editingId && main.querySelector('.gpu-form')) return;   // not before it's drawn: a link to #new opens it as the servers load
    formSlot.innerHTML = editingId === 'new' ? BoldLists.objectionHtml(was) + serverFormHtml(null) : '';

    if (!rawServers.length && editingId !== 'new') {
      msg.hidden = false;
      msg.textContent = 'No GPU servers registered yet.';
      views.hidden = true;
      if (jobsView) jobsView.hidden = true;
      listEl.innerHTML = '';
      return;
    }

    if (activeTab === 'jobs') {
      msg.hidden = true;
      views.hidden = true;
      if (jobsView) { jobsView.hidden = false; renderJobsTab(evaluated); }
      return;
    }
    if (jobsView) jobsView.hidden = true;

    var shown = M.filterServers(evaluated, Object.assign({}, filterOpts, { tab: activeTab }));
    msg.hidden = true;
    views.hidden = false;
    if (!shown.length) {
      var empty = hasFilter
        ? 'No servers match these filters.'
        : activeTab === 'issues' ? 'No offline or overloaded servers.'
        : 'No servers in this view.';
      listEl.innerHTML = '<li class="proj-none"><p class="proj-empty">' + esc(empty) + '</p></li>';
      return;
    }

    var head = views.getAttribute('data-view') === 'list'
      ? '<li class="gpu-line-head" aria-hidden="true"><span>Server</span><span>Model</span><span>GPUs</span><span>Free</span><span>VRAM free</span><span>Heartbeat</span></li>'
      : '';
    listEl.innerHTML = head + shown.map(function(e){
      if (editingId === e.id) return '<li id="' + esc(e.id) + '" class="gpu-editing">' + serverFormHtml(e.server) + '</li>';
      if (editingId === 'manual:' + e.id) return '<li id="' + esc(e.id) + '" class="gpu-editing">' + manualFormHtml(e.server) + '</li>';
      if (views.getAttribute('data-view') === 'list') return '<li id="' + esc(e.id) + '" data-monitor="gpu:' + esc(e.id) + '">' + serverLineHtml(e) + '</li>';
      return '<li id="' + esc(e.id) + '" class="is-' + e.tone + '" data-monitor="gpu:' + esc(e.id) + '">' + serverRowHtml(e) + '</li>';
    }).join('');
  }

  // One server's page: its numbers in full, its controls, and its probation.
  function renderOne(e, live){
    document.title = (e ? e.name : 'GPU server') + ' | BOLD Lab';
    nameCluster();
    el('gpuOneName').textContent = e ? e.name : 'Not found';
    if (live && (editingId || document.querySelector('#gpuOneProbation .li-objecting'))) return;
    el('gpuOneProbation').innerHTML = e ? BoldLists.probationHtml('gpuServers', e.id, e.server) : '';
    msg.hidden = !!e; msg.textContent = 'It may have been removed.'; views.hidden = !e;
    if (!e) { listEl.innerHTML = ''; return; }
    var open = !!listEl.querySelector('.gpu-details[open]') || !listEl.children.length;
    listEl.innerHTML = '<li id="' + esc(e.id) + '" class="is-' + e.tone + '">' + (editingId === e.id ? serverFormHtml(e.server) : editingId === 'manual:' + e.id ? manualFormHtml(e.server) : serverRowHtml(e)) + '</li>';
    var d = listEl.querySelector('.gpu-details'); if (d && open) d.open = true;
  }

  function showFormError(text){
    var p = main.querySelector('.gpu-form .ev-error');
    if (p) { p.textContent = text; p.hidden = false; }
  }

  function scrollToForm(){
    var f = main.querySelector('.gpu-form');
    if (f) f.scrollIntoView({ block: 'nearest' });
  }

  function saveServer(existing){
    if (busy || !canEdit || !me) return;
    var box = main.querySelector('.gpu-form');
    if (!box) return;
    var input = {
      id: existing ? existing.id : box.querySelector('.gf-id').value,
      name: box.querySelector('.gf-name').value,
      hostname: box.querySelector('.gf-host').value,
      location: box.querySelector('.gf-location').value,
      cluster: box.querySelector('.gf-cluster').value,
      tier: box.querySelector('.gf-tier') ? box.querySelector('.gf-tier').value : '',
      sharedHomeGroup: box.querySelector('.gf-home-group') ? box.querySelector('.gf-home-group').value : '',
      gpuModel: box.querySelector('.gf-model').value,
      expectedGpus: box.querySelector('.gf-gpus').value,
      vramPerGpuGb: box.querySelector('.gf-vram').value,
      staleMinutes: box.querySelector('.gf-stale').value,
      overloadPct: box.querySelector('.gf-overload').value,
      maintenance: box.querySelector('.gf-maint').checked,
      maintenanceNote: box.querySelector('.gf-maint-note').value,
      notes: box.querySelector('.gf-notes').value,
    };
    var check = M.validateServer(input);
    if (!check.ok) return showFormError(check.error);

    if (!existing && (rawServers || []).some(function(s){ return s.id === check.id; })) {
      return showFormError('A server with ID “' + check.id + '” already exists.');
    }
    if (!existing) {
      busy = true;
      BoldLists.add({ store: 'gpuServers', id: check.id, after: check.data, one: 'server', form: box }).then(function(r){ location.href = r.href; }, function(e){
        busy = false;
        if (e && e.cancelled) return;
        console.error('[BOLD GPU servers] adding failed', e);
        showFormError(BoldLists.whyNot(e));
      });
      return;
    }

    busy = true;
    var now = Date.now();
    var payload = Object.assign({}, check.data, {
      updatedBy: String(me.email || '').toLowerCase(),
      updatedAt: now,
    });
    var ref = db.collection('gpuServers').doc(check.id);
    ref.update(payload)
      .then(function(){ busy = false; editingId = null; render(); })
      .catch(function(e){
        busy = false;
        console.error('[BOLD GPU servers] saving failed', e);
        showFormError(errText(e, 'Could not save server. Check your permissions and try again.'));
      });
  }

  function saveManualStatus(id){
    if (busy || !canEdit || !me) return;
    var s = (rawServers || []).filter(function(x){ return x.id === id; })[0];
    var box = main.querySelector('.gpu-form');
    if (!s || !box) return;
    var state = box.querySelector('.gm-state').value;
    var expected = Math.max(1, Math.round(Number(s.expectedGpus || 1)));
    var freeGpus = Math.min(expected, Math.max(0, Math.round(Number(box.querySelector('.gm-free').value || 0))));
    var note = box.querySelector('.gm-note').value.trim().slice(0, 300);
    var vramTotalMb = Math.round((Number(s.vramPerGpuGb) || 80) * 1024);

    var gpus = [];
    if (state === 'ok') {
      var busyCount = expected - freeGpus;
      for (var i = 0; i < expected; i++) {
        var isBusy = i < busyCount;
        gpus.push({
          index: i,
          name: s.gpuModel || 'GPU',
          utilPct: isBusy ? 85 : 0,
          memUsedMb: isBusy ? Math.round(vramTotalMb * 0.85) : 0,
          memTotalMb: vramTotalMb,
          tempC: isBusy ? 65 : 32,
          processes: isBusy ? 1 : 0,
        });
      }
    }

    busy = true;
    var now = Date.now();
    db.collection('gpuServers').doc(id).update({
      telemetry: {
        reportedAt: now,
        source: 'manual',
        agentStatus: state === 'error' ? 'error' : 'ok',
        error: state === 'error' ? (note || 'Marked offline manually') : '',
        gpus: gpus,
      },
      updatedBy: String(me.email || '').toLowerCase(),
      updatedAt: now,
    }).then(function(){ busy = false; editingId = null; render(); })
      .catch(function(e){
        busy = false;
        showFormError(errText(e, 'Could not update status.'));
      });
  }

  function toggleMaintenance(id){
    if (busy || !canEdit || !me) return;
    var s = (rawServers || []).filter(function(x){ return x.id === id; })[0];
    if (!s) return;
    var next = !s.maintenance;
    var note = s.maintenanceNote || '';
    if (next) {
      var asked = prompt('Optional maintenance note for ' + s.name + ':', note);
      if (asked === null) return;
      note = asked.trim().slice(0, 300);
    }
    busy = true;
    db.collection('gpuServers').doc(id).update({
      maintenance: next,
      maintenanceNote: next ? note : '',
      updatedBy: String(me.email || '').toLowerCase(),
      updatedAt: Date.now(),
    }).then(function(){ busy = false; }).catch(function(e){
      busy = false;
      console.error('[BOLD GPU servers] maintenance toggle failed', e);
    });
  }

  function removeServer(id){
    if (busy || !canEdit) return;
    var s = (rawServers || []).filter(function(x){ return x.id === id; })[0];
    if (!s) return;
    if (!confirm('Remove ' + s.name + ' (' + s.id + ') from GPU servers?')) return;
    busy = true;
    db.collection('gpuServers').doc(id).delete()
      .then(function(){ busy = false; if (only) { location.href = 'gpu-servers.html'; return; } if (editingId === id || editingId === 'manual:' + id) editingId = null; })
      .catch(function(e){ busy = false; console.error('[BOLD GPU servers] delete failed', e); });
  }

  /* ---------- tabs & filters ---------- */
  function setTab(tab){
    var valid = ['all', 'issues', 'available', 'overloaded', 'offline', 'jobs'];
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

  searchInput.addEventListener('input', function(){ q = searchInput.value.trim(); render(); });
  if (clusterSelect) clusterSelect.addEventListener('change', function(){ clusterFilter = clusterSelect.value; render(); });
  if (tierSelect) tierSelect.addEventListener('change', function(){ tierFilter = tierSelect.value; render(); });
  modelSelect.addEventListener('change', function(){ modelFilter = modelSelect.value; render(); });
  if (myUserInput) myUserInput.addEventListener('input', function(){
    myUser = myUserInput.value.trim();
    if (!myUser) onlyMyJobs = false;
    try { if (myUser) localStorage.setItem(USER_KEY, myUser); else localStorage.removeItem(USER_KEY); } catch (e){}
    render();
  });
  clearBtn.addEventListener('click', function(){
    q = ''; modelFilter = ''; clusterFilter = ''; tierFilter = '';
    searchInput.value = ''; modelSelect.value = '';
    if (clusterSelect) clusterSelect.value = '';
    if (tierSelect) tierSelect.value = '';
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
    render();
  }
  // Which servers are open in the List view outlives a redraw.
  listEl.addEventListener('toggle', function(ev){
    var d = ev.target;
    if (!d.classList || !d.classList.contains('gpu-line')) return;
    var id = d.getAttribute('data-id');
    if (d.open) openIds[id] = true; else delete openIds[id];
  }, true);
  Array.prototype.forEach.call(main.querySelectorAll('.view-btn'), function(b){
    b.addEventListener('click', function(){ setView(b.getAttribute('data-view')); });
  });
  try { setView(localStorage.getItem(VIEW_KEY)); } catch (e){}

  /* ---------- button & form handlers ---------- */
  addBtn.addEventListener('click', function(){
    if (!canEdit) return;
    editingId = 'new';
    render();
    scrollToForm();
  });

  keysBtn.addEventListener('click', function(){
    if (!canEdit) return;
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
        keysResetForm = true;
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
      return;
    }

    var editBtn = t.closest && t.closest('.gpu-edit');
    if (editBtn && !editBtn.disabled) { editingId = editBtn.getAttribute('data-id'); render(); scrollToForm(); return; }
    var manBtn = t.closest && t.closest('.gpu-manual');
    if (manBtn && !manBtn.disabled) { editingId = 'manual:' + manBtn.getAttribute('data-id'); render(); scrollToForm(); return; }
    var maintBtn = t.closest && t.closest('.gpu-maint');
    if (maintBtn && !maintBtn.disabled) { toggleMaintenance(maintBtn.getAttribute('data-id')); return; }
    var remBtn = t.closest && t.closest('.gpu-remove');
    if (remBtn && !remBtn.disabled) { removeServer(remBtn.getAttribute('data-id')); return; }
    if (t.closest && t.closest('.gf-cancel')) { editingId = null; render(); return; }
    if (t.closest && t.closest('.gf-save')) {
      var existing = editingId && editingId !== 'new'
        ? (rawServers || []).filter(function(x){ return x.id === editingId; })[0]
        : null;
      saveServer(existing);
      return;
    }
    var gmSave = t.closest && t.closest('.gm-save');
    if (gmSave) { saveManualStatus(gmSave.getAttribute('data-id')); return; }
    var copyBtn = t.closest && t.closest('.gpu-copy-btn');
    if (copyBtn) {
      var cmd = copyBtn.getAttribute('data-copy') || '';
      var done = function(){
        var prev = copyBtn.textContent;
        copyBtn.textContent = 'Copied';
        copyBtn.classList.add('is-copied');
        setTimeout(function(){ copyBtn.textContent = prev; copyBtn.classList.remove('is-copied'); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(cmd).then(done, function(){});
      }
    }
  });
  main.addEventListener('change', function(e){
    if (e.target && e.target.classList && e.target.classList.contains('gj-mine-only')) {
      onlyMyJobs = !!e.target.checked;
      render();
    }
  });

  /* ---------- live watch & periodic staleness refresh ---------- */
  var initialHash = (location.hash || '').slice(1);
  if (!only && ['issues', 'available', 'overloaded', 'offline', 'jobs'].indexOf(initialHash) !== -1) setTab(initialHash);

  function loadClusters(){
    BoldLists.get(db, BoldCollections.get('clusters')).then(function(rows){
      clusters = rows; nameCluster();
      var sel = main.querySelector('.gf-cluster'), now = sel && sel.value;
      if (sel) { var s = editingId !== 'new' && (rawServers || []).filter(function(x){ return x.id === editingId; })[0]; now = now || (s ? s.cluster : toCluster) || ''; sel.innerHTML = '<option value="">None</option>' + clusters.map(function(c){ return '<option value="' + esc(c.id) + '">' + esc(c.title) + '</option>'; }).join(''); sel.value = now; }
    }, function(err){ console.error('[BOLD GPU servers] loading the clusters failed', err); });
  }
  // One server's page goes back to its cluster.
  function nameCluster(){
    var s = only && (rawServers || []).filter(function(x){ return x.id === only; })[0], c = s && clusters.filter(function(x){ return x.id === s.cluster; })[0], a = document.querySelector('.hero .back-link');
    if (c && a) { a.href = c.href; a.textContent = '← ' + c.title; }
  }

  function startWatch(){
    loadClusters();
    if (unsub) { unsub(); unsub = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    rawServers = null;
    render();
    unsub = db.collection('gpuServers').onSnapshot(function(snap){
      rawServers = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      if (initialHash && ['all', 'issues', 'available', 'overloaded', 'offline', 'jobs', 'new'].indexOf(initialHash) === -1) openIds[initialHash] = true;
      render(true);
      if (initialHash && ['all', 'issues', 'available', 'overloaded', 'offline', 'jobs', 'new'].indexOf(initialHash) === -1) {
        var node = document.getElementById(initialHash);
        if (node) node.scrollIntoView({ block: 'center' });
        initialHash = '';
      }
    }, function(err){
      console.error('[BOLD GPU servers] loading failed', err);
      msg.hidden = false;
      msg.textContent = 'Could not load GPU servers.';
      views.hidden = true;
    });
    // Re-evaluate heartbeat staleness every 15s while open without writing anything.
    tickTimer = setInterval(function(){ if (rawServers) render(true); }, 15000);
  }

  BOLD.onAccess(function(){
    canEdit = BOLD.can('gpu-servers', 'edit');
    if (!canEdit) { editingId = null; keysOpen = false; createdToken = null; }
    if (canEdit && !only && BOLD.takeLinkAction('new')) {
      BoldLists.removed(db).then(function(r){ was = r; editingId = 'new'; render(); scrollToForm(); });
    }
    render();
  });

  // What someone objected to, under the list, for whoever added it (lists.js).
  var removedStop = null;
  function followRemoved(){
    if (removedStop) { removedStop(); removedStop = null; }
    el('gpuRemoved').innerHTML = '';
    if (me && !only) removedStop = BoldLists.watchRemoved(db, BoldCollections.get('gpu-servers'), function(r){ el('gpuRemoved').innerHTML = BoldLists.removedHtml(BoldCollections.get('gpu-servers'), r); });
  }
  BOLD.onUser(function(user){
    me = user;
    if (!user) followRemoved(); else BOLD.onAccess(function(){ if (me === user) followRemoved(); });
    if (!user) {
      if (unsub) { unsub(); unsub = null; }
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      rawServers = null; canEdit = false; editingId = null; keysOpen = false;
      msg.hidden = false; msg.textContent = 'Sign in to see GPU servers.';
      views.hidden = true;
      return;
    }
    startWatch();
  });
})();
