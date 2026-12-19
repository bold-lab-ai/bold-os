// Pure health evaluation, capacity calculation, sorting, filtering and validation
// for GPU servers (gpu-servers.html, pages/gpu-servers.js; the agents' list_gpu_servers, functions/api.js).
// Shared by the server and the pages, as merge.js: copied to assets/js/ by eleventy.config.js.
// Plain classic script so the browser and Node unit tests (via vm) share the exact logic.
(function(root){
  'use strict';

  var DEFAULT_STALE_MINUTES = 10;
  var DEFAULT_OVERLOAD_PCT = 90;
  var HOT_TEMP_C = 85;
  var HIGH_RAM_PCT = 95;
  var HIGH_LOAD_RATIO = 1.5;

  var STATUS_META = {
    offline:     { key: 'offline',     label: 'Offline',      tone: 'danger',  rank: 0, isIssue: true },
    fault:       { key: 'fault',       label: 'GPU fault',    tone: 'danger',  rank: 1, isIssue: true },
    overloaded:  { key: 'overloaded',  label: 'Overloaded',   tone: 'warn',    rank: 2, isIssue: true },
    awaiting:    { key: 'awaiting',    label: 'No heartbeat', tone: 'warn',    rank: 3, isIssue: true },
    busy:        { key: 'busy',        label: 'Busy',         tone: 'warn',    rank: 4, isIssue: false },
    healthy:     { key: 'healthy',     label: 'Available',    tone: 'success', rank: 5, isIssue: false },
    maintenance: { key: 'maintenance', label: 'Maintenance',  tone: 'neutral', rank: 6, isIssue: false },
  };

  function clamp(n, min, max){
    var x = Number(n);
    if (!isFinite(x)) return min;
    return Math.min(max, Math.max(min, x));
  }

  function slugifyId(s){
    return String(s || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '');
  }

  function validServerId(id){
    return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(String(id || ''));
  }

  function validateServer(input){
    var raw = input || {};
    var id = raw.id ? String(raw.id).trim().toLowerCase() : slugifyId(raw.name);
    var name = String(raw.name || '').trim();
    var hostname = String(raw.hostname || '').trim();
    var location = String(raw.location || '').trim();
    var cluster = String(raw.cluster || '').trim();   // the cluster it's in (list_clusters/{id}), or ''
    var tier = String(raw.tier || '').trim();
    var sharedHomeGroup = String(raw.sharedHomeGroup || '').trim();
    var gpuModel = String(raw.gpuModel || '').trim();
    var expectedGpus = Math.round(Number(raw.expectedGpus));
    var vramPerGpuGb = raw.vramPerGpuGb === '' || raw.vramPerGpuGb === null || raw.vramPerGpuGb === undefined
      ? 0 : Number(raw.vramPerGpuGb);
    var staleMinutes = raw.staleMinutes === '' || raw.staleMinutes === null || raw.staleMinutes === undefined
      ? DEFAULT_STALE_MINUTES : Math.round(Number(raw.staleMinutes));
    var overloadPct = raw.overloadPct === '' || raw.overloadPct === null || raw.overloadPct === undefined
      ? DEFAULT_OVERLOAD_PCT : Math.round(Number(raw.overloadPct));
    var maintenance = !!raw.maintenance;
    var maintenanceNote = String(raw.maintenanceNote || '').trim();
    var notes = String(raw.notes || '').trim();

    if (!name) return { ok: false, error: 'Give the server a name.' };
    if (name.length > 80) return { ok: false, error: 'Server name must be 80 characters or fewer.' };
    if (!validServerId(id)) return { ok: false, error: 'Server ID must use lowercase letters, digits, and hyphens (e.g. bold-h100-01).' };
    if (hostname.length > 160) return { ok: false, error: 'Hostname must be 160 characters or fewer.' };
    if (location.length > 120) return { ok: false, error: 'Location must be 120 characters or fewer.' };
    if (!/^[a-z0-9-]{0,60}$/.test(cluster)) return { ok: false, error: 'Choose one of the clusters.' };
    if (tier.length > 40) return { ok: false, error: 'Tier must be 40 characters or fewer.' };
    if (!/^[a-z0-9._-]{0,60}$/i.test(sharedHomeGroup)) return { ok: false, error: 'Shared /home group must use letters, digits, dots, underscores, or hyphens (60 characters max).' };
    if (!gpuModel) return { ok: false, error: 'Specify the GPU model (e.g. H100 80GB).' };
    if (gpuModel.length > 80) return { ok: false, error: 'GPU model must be 80 characters or fewer.' };
    if (!isFinite(expectedGpus) || expectedGpus < 1 || expectedGpus > 64) return { ok: false, error: 'GPU count must be a whole number between 1 and 64.' };
    if (!isFinite(vramPerGpuGb) || vramPerGpuGb < 0 || vramPerGpuGb > 2048) return { ok: false, error: 'VRAM per GPU (GB) must be between 0 and 2048.' };
    if (!isFinite(staleMinutes) || staleMinutes < 1 || staleMinutes > 1440) return { ok: false, error: 'Offline threshold must be between 1 and 1440 minutes.' };
    if (!isFinite(overloadPct) || overloadPct < 50 || overloadPct > 100) return { ok: false, error: 'Overload threshold must be between 50% and 100%.' };
    if (maintenanceNote.length > 300) return { ok: false, error: 'Maintenance note must be 300 characters or fewer.' };
    if (notes.length > 5000) return { ok: false, error: 'Notes must be 5,000 characters or fewer.' };

    return {
      ok: true,
      id: id,
      data: {
        name: name,
        hostname: hostname,
        location: location,
        cluster: cluster,
        tier: tier,
        sharedHomeGroup: sharedHomeGroup,
        gpuModel: gpuModel,
        expectedGpus: expectedGpus,
        vramPerGpuGb: Math.round(vramPerGpuGb * 10) / 10,
        staleMinutes: staleMinutes,
        overloadPct: overloadPct,
        maintenance: maintenance,
        maintenanceNote: maintenanceNote,
        notes: notes,
      },
    };
  }

  function gpuMemPct(g){
    if (!g || !g.memTotalMb || g.memTotalMb <= 0) return 0;
    return clamp((Number(g.memUsedMb || 0) / Number(g.memTotalMb)) * 100, 0, 100);
  }

  function gpuJobs(g){
    return g && Array.isArray(g.jobs) ? g.jobs : [];
  }

  function gpuProcessCount(g){
    if (!g) return 0;
    var jobs = gpuJobs(g);
    var count = Math.max(0, Math.round(Number(g.processes || 0)));
    return jobs.length > count ? jobs.length : count;
  }

  function isGpuFree(g, maxUtilPct){
    if (!g) return false;
    var memPct = gpuMemPct(g);
    var util = clamp(g.utilPct || 0, 0, 100);
    var utilLimit = typeof maxUtilPct === 'number' && isFinite(maxUtilPct) ? clamp(maxUtilPct, 0, 100) : 15;
    var procs = gpuProcessCount(g);
    return memPct < 10 && util < utilLimit && procs === 0;
  }

  function gpuTone(g, overloadPct){
    var threshold = overloadPct || DEFAULT_OVERLOAD_PCT;
    var memPct = gpuMemPct(g);
    var util = clamp(g.utilPct || 0, 0, 100);
    var temp = Number(g.tempC || 0);
    if (temp >= HOT_TEMP_C || memPct >= threshold || util >= threshold) return 'overloaded';
    if (isGpuFree(g)) return 'free';
    return 'busy';
  }

  function evaluateServer(server, now){
    var s = server || {};
    var tsNow = typeof now === 'number' ? now : Date.now();
    var staleMinutes = clamp(s.staleMinutes || DEFAULT_STALE_MINUTES, 1, 1440);
    var overloadPct = clamp(s.overloadPct || DEFAULT_OVERLOAD_PCT, 50, 100);
    var expectedGpus = Math.max(0, Math.round(Number(s.expectedGpus || 0)));
    var tel = s.telemetry && typeof s.telemetry === 'object' ? s.telemetry : null;
    var reportedAt = tel && typeof tel.reportedAt === 'number' ? tel.reportedAt : 0;
    var gpus = tel && Array.isArray(tel.gpus) ? tel.gpus : [];
    var host = tel && tel.host && typeof tel.host === 'object' ? tel.host : null;

    var ageMs = reportedAt > 0 ? Math.max(0, tsNow - reportedAt) : null;
    var isManual = tel && tel.source === 'manual';
    var stale = !isManual && reportedAt > 0 && ageMs > staleMinutes * 60000;

    var gpusReported = gpus.length;
    var gpusTotal = expectedGpus || gpusReported;
    var gpusFree = 0, gpusBusy = 0;
    var memUsedMb = 0, memTotalMb = 0, utilSum = 0, maxTempC = 0, totalProcesses = 0;

    gpus.forEach(function(g){
      if (!g) return;
      if (isGpuFree(g)) gpusFree++; else gpusBusy++;
      memUsedMb += Math.max(0, Number(g.memUsedMb || 0));
      memTotalMb += Math.max(0, Number(g.memTotalMb || 0));
      utilSum += clamp(g.utilPct || 0, 0, 100);
      if (Number(g.tempC || 0) > maxTempC) maxTempC = Number(g.tempC || 0);
      totalProcesses += gpuProcessCount(g);
    });

    // If no telemetry yet, estimate total VRAM from expectedGpus * vramPerGpuGb for inventory visibility.
    var vramTotalGb = memTotalMb > 0
      ? memTotalMb / 1024
      : (gpusTotal > 0 && Number(s.vramPerGpuGb) > 0 ? gpusTotal * Number(s.vramPerGpuGb) : 0);
    var vramUsedGb = memUsedMb / 1024;
    var vramFreeGb = Math.max(0, vramTotalGb - vramUsedGb);
    var vramPct = memTotalMb > 0 ? clamp((memUsedMb / memTotalMb) * 100, 0, 100) : 0;
    var avgUtilPct = gpusReported > 0 ? Math.round(utilSum / gpusReported) : 0;

    var hostMemPct = host && host.memTotalGb > 0
      ? clamp((Number(host.memUsedGb || 0) / Number(host.memTotalGb)) * 100, 0, 100)
      : 0;
    var hostLoadRatio = host && host.cpuCores > 0
      ? Number(host.cpuLoad1 || 0) / Number(host.cpuCores)
      : 0;

    var status = 'healthy';
    var reasons = [];

    if (s.maintenance) {
      status = 'maintenance';
      reasons.push(s.maintenanceNote || 'Scheduled maintenance');
    } else if (!reportedAt) {
      status = 'awaiting';
      reasons.push('No heartbeat received yet');
    } else if (tel.agentStatus === 'error') {
      status = 'offline';
      reasons.push(tel.error || 'Reporter error on host');
    } else if (stale) {
      status = 'offline';
      reasons.push('No heartbeat for ' + formatAge(ageMs));
    } else if (expectedGpus > 0 && gpusReported < expectedGpus) {
      status = 'fault';
      reasons.push(gpusReported + ' of ' + expectedGpus + ' GPUs detected');
    } else {
      var overloadReasons = [];
      if (avgUtilPct >= overloadPct) overloadReasons.push('GPU util ' + avgUtilPct + '%');
      if (vramPct >= overloadPct) overloadReasons.push('VRAM ' + Math.round(vramPct) + '%');
      if (gpusReported > 0 && gpusFree === 0 && overloadReasons.length === 0 && (avgUtilPct >= Math.max(75, overloadPct - 10) || vramPct >= Math.max(75, overloadPct - 10))) {
        overloadReasons.push('All ' + gpusReported + ' GPUs at high load');
      }
      if (maxTempC >= HOT_TEMP_C) overloadReasons.push('GPU temp ' + Math.round(maxTempC) + '°C');
      if (hostMemPct >= HIGH_RAM_PCT) overloadReasons.push('Host RAM ' + Math.round(hostMemPct) + '%');
      if (hostLoadRatio >= HIGH_LOAD_RATIO) overloadReasons.push('High CPU load (' + Number(host.cpuLoad1).toFixed(1) + ' / ' + host.cpuCores + ' cores)');

      if (overloadReasons.length) {
        status = 'overloaded';
        reasons = overloadReasons;
      } else if (gpusReported > 0 && (gpusFree === 0 || vramPct >= 70 || avgUtilPct >= 70)) {
        status = 'busy';
        reasons.push(gpusFree === 0 ? 'All ' + gpusReported + ' GPUs in use' : gpusFree + ' of ' + gpusReported + ' GPUs free');
      } else {
        status = 'healthy';
        reasons.push(gpusFree + ' of ' + gpusTotal + ' GPUs free');
      }
    }

    var online = status !== 'offline' && status !== 'awaiting' && status !== 'maintenance';
    // Offline/maintenance/awaiting servers don't contribute free GPUs or live free VRAM.
    var availableGpus = online ? gpusFree : 0;
    var availableVramGb = online ? vramFreeGb : 0;
    var meta = STATUS_META[status];

    return {
      server: s,
      id: s.id || '',
      name: s.name || s.id || 'Unnamed server',
      hostname: s.hostname || '',
      cluster: s.cluster || '',
      tier: s.tier || '',
      sharedHomeGroup: s.sharedHomeGroup || '',
      gpuModel: s.gpuModel || (gpus[0] && gpus[0].name) || 'GPU',
      status: status,
      label: meta.label,
      tone: meta.tone,
      rank: meta.rank,
      isIssue: meta.isIssue,
      online: online,
      stale: stale,
      reasons: reasons,
      gpus: gpus,
      host: host,
      hostMemPct: Math.round(hostMemPct),
      gpusTotal: gpusTotal,
      gpusReported: gpusReported,
      gpusFree: availableGpus,
      gpusBusy: online ? gpusBusy : 0,
      vramTotalGb: vramTotalGb,
      vramUsedGb: online ? vramUsedGb : 0,
      vramFreeGb: availableVramGb,
      vramPct: Math.round(vramPct),
      avgUtilPct: avgUtilPct,
      maxTempC: Math.round(maxTempC),
      totalProcesses: totalProcesses,
      reportedAt: reportedAt,
      ageMs: ageMs,
      overloadPct: overloadPct,
      staleMinutes: staleMinutes,
      source: tel && tel.source ? tel.source : '',
    };
  }

  function summarizeFleet(evaluated){
    var out = {
      serversTotal: 0,
      serversOnline: 0,
      serversOffline: 0,
      serversFault: 0,
      serversOverloaded: 0,
      serversMaintenance: 0,
      serversAwaiting: 0,
      issuesCount: 0,
      gpusTotal: 0,
      gpusOnline: 0,
      gpusFree: 0,
      gpusBusy: 0,
      vramTotalGb: 0,
      vramOnlineGb: 0,
      vramUsedGb: 0,
      vramFreeGb: 0,
      byModel: [],
      byCluster: [],
      byTier: [],
      activeJobsCount: 0,
    };
    var models = {}, clusters = {}, tiers = {};
    (evaluated || []).forEach(function(e){
      if (!e) return;
      out.serversTotal++;
      if (e.online) out.serversOnline++;
      if (e.status === 'offline') out.serversOffline++;
      if (e.status === 'fault') out.serversFault++;
      if (e.status === 'overloaded') out.serversOverloaded++;
      if (e.status === 'maintenance') out.serversMaintenance++;
      if (e.status === 'awaiting') out.serversAwaiting++;
      if (e.isIssue) out.issuesCount++;

      out.gpusTotal += e.gpusTotal;
      if (e.online) {
        out.gpusOnline += e.gpusReported;
        out.gpusFree += e.gpusFree;
        out.gpusBusy += e.gpusBusy;
        out.vramOnlineGb += e.vramTotalGb;
        out.vramUsedGb += e.vramUsedGb;
        out.vramFreeGb += e.vramFreeGb;
      }
      out.vramTotalGb += e.vramTotalGb;

      var m = e.gpuModel || 'GPU';
      if (!models[m]) models[m] = { model: m, total: 0, online: 0, free: 0 };
      models[m].total += e.gpusTotal;
      if (e.online) {
        models[m].online += e.gpusReported;
        models[m].free += e.gpusFree;
      }
      if (e.cluster) {
        if (!clusters[e.cluster]) clusters[e.cluster] = { cluster: e.cluster, total: 0, online: 0, free: 0 };
        clusters[e.cluster].total += e.gpusTotal;
        if (e.online) {
          clusters[e.cluster].online += e.gpusReported;
          clusters[e.cluster].free += e.gpusFree;
        }
      }
      if (e.tier) {
        if (!tiers[e.tier]) tiers[e.tier] = { tier: e.tier, total: 0, online: 0, free: 0 };
        tiers[e.tier].total += e.gpusTotal;
        if (e.online) {
          tiers[e.tier].online += e.gpusReported;
          tiers[e.tier].free += e.gpusFree;
        }
      }
    });
    out.byModel = Object.keys(models).map(function(k){ return models[k]; })
      .sort(function(a, b){ return b.total - a.total || a.model.localeCompare(b.model); });
    out.byCluster = Object.keys(clusters).map(function(k){ return clusters[k]; })
      .sort(function(a, b){ return a.cluster.localeCompare(b.cluster); });
    out.byTier = Object.keys(tiers).map(function(k){ return tiers[k]; })
      .sort(function(a, b){ return a.tier.localeCompare(b.tier); });
    out.activeJobsCount = aggregateJobs(evaluated).length;
    return out;
  }

  function sortServers(evaluated){
    return (evaluated || []).slice().sort(function(a, b){
      if (a.rank !== b.rank) return a.rank - b.rank;
      return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
    });
  }

  function filterServers(evaluated, opts){
    var o = opts || {};
    var tab = o.tab || 'all';
    var model = String(o.model || '').trim().toLowerCase();
    var cluster = String(o.cluster || '').trim().toLowerCase();
    var tier = String(o.tier || '').trim().toLowerCase();
    var user = String(o.user || '').trim().toLowerCase();
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sortServers(evaluated).filter(function(e){
      if (tab === 'issues' && !e.isIssue) return false;
      if (tab === 'available' && !(e.online && e.gpusFree > 0)) return false;
      if (tab === 'overloaded' && e.status !== 'overloaded') return false;
      if (tab === 'offline' && !(e.status === 'offline' || e.status === 'fault' || e.status === 'awaiting')) return false;
      if (model && String(e.gpuModel || '').toLowerCase() !== model) return false;
      if (cluster && String(e.cluster || '').toLowerCase() !== cluster) return false;
      if (tier && String(e.tier || '').toLowerCase() !== tier) return false;
      if (user) {
        var hasUser = e.online && (e.gpus || []).some(function(g){
          return gpuJobs(g).some(function(j){ return String(j.user || '').toLowerCase() === user; });
        });
        if (!hasUser) return false;
      }
      if (!words.length) return true;
      var s = e.server || {};
      var jobText = [];
      (e.gpus || []).forEach(function(g){
        gpuJobs(g).forEach(function(j){
          if (j.user) jobText.push(j.user);
          if (j.container) jobText.push(j.container);
        });
      });
      var hay = [e.id, e.name, s.hostname, s.location, s.cluster, s.tier, s.sharedHomeGroup, e.gpuModel, e.label, e.reasons.join(' '), s.notes, s.maintenanceNote, jobText.join(' ')].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) !== -1; });
    });
  }

  function stripAgo(value){
    var s = String(value || '').trim();
    if (!s) return '';
    if (s.slice(-4) === ' ago') s = s.slice(0, -4);
    if (s.indexOf('About ') === 0) s = '~' + s.slice(6);
    return s;
  }

  function compactGpuIndices(indices){
    var uniq = [];
    (indices || []).forEach(function(n){
      var x = Number(n);
      if (isFinite(x) && uniq.indexOf(x) === -1) uniq.push(x);
    });
    if (!uniq.length) return '';
    uniq.sort(function(a, b){ return a - b; });
    var runs = [], start = uniq[0], end = uniq[0];
    for (var i = 1; i < uniq.length; i++) {
      if (uniq[i] === end + 1) { end = uniq[i]; }
      else { runs.push([start, end]); start = end = uniq[i]; }
    }
    runs.push([start, end]);
    return runs.map(function(r){ return r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1]; }).join(', ');
  }

  // Group per-GPU job entries across online servers into job rows (multi-GPU Docker containers
  // become one row with all their GPU indices and total VRAM; bare processes stay per PID).
  function aggregateJobs(evaluated, opts){
    var o = opts || {};
    var wantServer = String(o.serverId || '').trim().toLowerCase();
    var wantCluster = String(o.cluster || '').trim().toLowerCase();
    var wantTier = String(o.tier || '').trim().toLowerCase();
    var wantUser = String(o.user || '').trim().toLowerCase();
    var wantGpu = o.gpuIndex !== undefined && o.gpuIndex !== null && o.gpuIndex !== '' ? Number(o.gpuIndex) : null;
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    var grouped = {}, order = [];

    (evaluated || []).forEach(function(e){
      if (!e || !e.online) return;
      if (wantServer && String(e.id || '').toLowerCase() !== wantServer) return;
      if (wantCluster && String(e.cluster || '').toLowerCase() !== wantCluster) return;
      if (wantTier && String(e.tier || '').toLowerCase() !== wantTier) return;
      (e.gpus || []).forEach(function(g){
        if (!g) return;
        if (wantGpu !== null && Number(g.index) !== wantGpu) return;
        gpuJobs(g).forEach(function(j){
          if (!j) return;
          var user = String(j.user || '').trim();
          var container = String(j.container || '').trim();
          var isBare = !container;
          var pid = Number(j.pid || 0);
          var memMb = Math.max(0, Number(j.memMb || 0));
          var jobKey = container ? (e.id + '::' + container) : (e.id + '::bare:' + user + ':' + pid);
          var row = grouped[jobKey];
          if (!row) {
            row = {
              key: jobKey,
              container: container,
              label: container || ('bare (pid ' + (pid || '?') + ')'),
              isBare: isBare,
              user: user,
              uptime: stripAgo(j.uptime),
              serverId: e.id,
              serverName: e.name,
              hostname: e.hostname || '',
              cluster: e.cluster || '',
              tier: e.tier || '',
              gpuModel: e.gpuModel || '',
              pids: [],
              gpuIndices: [],
              memMbs: [],
              totalMemMb: 0,
            };
            grouped[jobKey] = row;
            order.push(row);
          }
          if (pid && row.pids.indexOf(pid) === -1) row.pids.push(pid);
          if (row.gpuIndices.indexOf(Number(g.index)) === -1) row.gpuIndices.push(Number(g.index));
          if (memMb > 0) row.memMbs.push(memMb);
          row.totalMemMb += memMb;
          if (!row.uptime && j.uptime) row.uptime = stripAgo(j.uptime);
        });
      });
    });

    return order.map(function(r){
      r.gpuIndices.sort(function(a, b){ return a - b; });
      r.gpusLabel = compactGpuIndices(r.gpuIndices);
      return r;
    }).filter(function(r){
      if (wantUser && r.user.toLowerCase() !== wantUser) return false;
      if (!words.length) return true;
      var hay = [r.container, r.label, r.user, r.serverId, r.serverName, r.hostname, r.cluster, r.tier, r.gpuModel].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) !== -1; });
    }).sort(function(a, b){
      return a.serverName.localeCompare(b.serverName, undefined, { numeric: true, sensitivity: 'base' })
        || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
    });
  }

  // Collapse servers sharing a `sharedHomeGroup` to a single representative host for rsync.
  function collapseSyncTargets(servers){
    var hosts = [], seenGroups = {}, groupMembers = {};
    (servers || []).forEach(function(item){
      var s = item && item.server ? item.server : item;
      if (!s) return;
      var host = String(s.hostname || s.id || s.name || '').trim();
      if (!host) return;
      var grp = String(s.sharedHomeGroup || '').trim();
      if (!grp) {
        if (hosts.indexOf(host) === -1) hosts.push(host);
        return;
      }
      if (!groupMembers[grp]) groupMembers[grp] = [];
      groupMembers[grp].push(host);
      if (!seenGroups[grp]) {
        seenGroups[grp] = host;
        hosts.push(host);
      }
    });
    var groups = Object.keys(seenGroups).map(function(g){
      return { group: g, representative: seenGroups[g], members: groupMembers[g] };
    });
    return { hosts: hosts, groups: groups };
  }

  // Passive free-GPU discovery (replaces `ftk find-gpus`): narrows by cluster/tier/server/VRAM,
  // prefers smaller adequate GPUs first (cheapest tier), then nodes with more free GPUs.
  function findFreeGpus(evaluated, opts){
    var o = opts || {};
    var need = Math.max(1, Math.round(Number(o.need || 1)));
    var limit = Math.max(1, Math.round(Number(o.limit || 5)));
    var minVramGb = o.minVramGb !== undefined && o.minVramGb !== null && o.minVramGb !== '' ? Number(o.minVramGb) : null;
    var maxUtilPct = o.maxUtilPct !== undefined && o.maxUtilPct !== null ? Number(o.maxUtilPct) : 15;
    var wantCluster = String(o.cluster || '').trim().toLowerCase();
    var wantTier = String(o.tier || '').trim().toLowerCase();
    var wantServer = String(o.serverId || '').trim().toLowerCase();
    var wantIndices = Array.isArray(o.gpuIndices) && o.gpuIndices.length
      ? o.gpuIndices.map(function(x){ return Number(x); }).filter(function(x){ return isFinite(x) && x >= 0; })
      : null;
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);

    var scoped = (evaluated || []).filter(function(e){
      if (!e) return false;
      if (wantCluster && String(e.cluster || '').toLowerCase() !== wantCluster) return false;
      if (wantTier && String(e.tier || '').toLowerCase() !== wantTier) return false;
      if (wantServer) {
        var idMatch = String(e.id || '').toLowerCase() === wantServer;
        var hostMatch = String(e.hostname || '').toLowerCase() === wantServer;
        var shortHost = String(e.hostname || '').toLowerCase().split('.')[0];
        if (!idMatch && !hostMatch && shortHost !== wantServer) return false;
      }
      if (words.length) {
        var s = e.server || {};
        var hay = [e.id, e.name, s.hostname, s.location, s.cluster, s.tier, e.gpuModel, s.notes].join(' ').toLowerCase();
        if (!words.every(function(w){ return hay.indexOf(w) !== -1; })) return false;
      }
      return true;
    });

    var candidates = [];
    scoped.forEach(function(e){
      if (!e.online) return;
      var ready = [];
      (e.gpus || []).slice().sort(function(a, b){ return Number(a.index) - Number(b.index); }).forEach(function(g){
        if (!g) return;
        if (wantIndices && wantIndices.indexOf(Number(g.index)) === -1) return;
        if (minVramGb !== null && isFinite(minVramGb) && Number(g.memTotalMb || 0) < minVramGb * 1024) return;
        if (!isGpuFree(g, maxUtilPct)) return;
        ready.push({
          index: Number(g.index),
          name: g.name || e.gpuModel,
          utilPct: Math.round(Number(g.utilPct || 0)),
          memUsedMb: Math.round(Number(g.memUsedMb || 0)),
          memTotalMb: Math.round(Number(g.memTotalMb || 0)),
          tempC: Math.round(Number(g.tempC || 0)),
        });
      });
      if (ready.length < need) return;
      var vramPerGpu = ready[0] && ready[0].memTotalMb ? ready[0].memTotalMb : (Number(e.server && e.server.vramPerGpuGb) || 0) * 1024;
      candidates.push({
        serverId: e.id,
        name: e.name,
        hostname: e.hostname || '',
        cluster: e.cluster || '',
        tier: e.tier || '',
        sharedHomeGroup: e.sharedHomeGroup || '',
        gpuModel: e.gpuModel,
        vramPerGpuMb: vramPerGpu,
        freeGpusTotal: ready.length,
        gpus: o.exhaustive ? ready : ready.slice(0, need),
        deviceArg: (o.exhaustive ? ready : ready.slice(0, need)).map(function(g){ return g.index; }).join(','),
      });
    });

    // Prefer smallest adequate GPU (cheapest tier) first, then more free GPUs, then natural name order.
    candidates.sort(function(a, b){
      var va = a.vramPerGpuMb || 1e9, vb = b.vramPerGpuMb || 1e9;
      if (va !== vb) return va - vb;
      if (b.freeGpusTotal !== a.freeGpusTotal) return b.freeGpusTotal - a.freeGpusTotal;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    var limited = candidates.slice(0, limit);
    return {
      satisfied: limited.length > 0,
      scopedServers: scoped.length,
      totalMatching: candidates.length,
      candidates: limited,
      syncTargets: collapseSyncTargets(limited),
    };
  }

  function formatAge(ms){
    if (ms === null || ms === undefined || !isFinite(ms)) return 'never';
    var sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return sec + 's';
    var min = Math.round(sec / 60);
    if (min < 60) return min + 'm';
    var hr = Math.floor(min / 60);
    var rem = min % 60;
    if (hr < 48) return rem ? hr + 'h ' + rem + 'm' : hr + 'h';
    return Math.round(hr / 24) + 'd';
  }

  function formatGb(gb){
    var v = Number(gb || 0);
    if (!isFinite(v) || v <= 0) return '0 GB';
    if (v >= 1024) return (v / 1024).toFixed(v >= 10240 ? 1 : 2) + ' TB';
    return (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10) + ' GB';
  }

  var api = {
    DEFAULT_STALE_MINUTES: DEFAULT_STALE_MINUTES,
    DEFAULT_OVERLOAD_PCT: DEFAULT_OVERLOAD_PCT,
    HOT_TEMP_C: HOT_TEMP_C,
    STATUS_META: STATUS_META,
    slugifyId: slugifyId,
    validServerId: validServerId,
    validateServer: validateServer,
    gpuMemPct: gpuMemPct,
    gpuJobs: gpuJobs,
    gpuProcessCount: gpuProcessCount,
    isGpuFree: isGpuFree,
    gpuTone: gpuTone,
    evaluateServer: evaluateServer,
    summarizeFleet: summarizeFleet,
    sortServers: sortServers,
    filterServers: filterServers,
    stripAgo: stripAgo,
    compactGpuIndices: compactGpuIndices,
    aggregateJobs: aggregateJobs,
    collapseSyncTargets: collapseSyncTargets,
    findFreeGpus: findFreeGpus,
    formatAge: formatAge,
    formatGb: formatGb,
  };

  root.BoldGpuServers = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
