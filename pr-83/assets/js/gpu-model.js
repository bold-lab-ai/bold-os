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

  function isGpuFree(g){
    if (!g) return false;
    var memPct = gpuMemPct(g);
    var util = clamp(g.utilPct || 0, 0, 100);
    var procs = Number(g.processes || 0);
    return memPct < 10 && util < 15 && procs === 0;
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
      totalProcesses += Math.max(0, Math.round(Number(g.processes || 0)));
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
    };
    var models = {};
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
    });
    out.byModel = Object.keys(models).map(function(k){ return models[k]; })
      .sort(function(a, b){ return b.total - a.total || a.model.localeCompare(b.model); });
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
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sortServers(evaluated).filter(function(e){
      if (tab === 'issues' && !e.isIssue) return false;
      if (tab === 'available' && !(e.online && e.gpusFree > 0)) return false;
      if (tab === 'overloaded' && e.status !== 'overloaded') return false;
      if (tab === 'offline' && !(e.status === 'offline' || e.status === 'fault' || e.status === 'awaiting')) return false;
      if (model && String(e.gpuModel || '').toLowerCase() !== model) return false;
      if (!words.length) return true;
      var s = e.server || {};
      var hay = [e.id, e.name, s.hostname, s.location, e.gpuModel, e.label, e.reasons.join(' '), s.notes, s.maintenanceNote].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) !== -1; });
    });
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
    isGpuFree: isGpuFree,
    gpuTone: gpuTone,
    evaluateServer: evaluateServer,
    summarizeFleet: summarizeFleet,
    sortServers: sortServers,
    filterServers: filterServers,
    formatAge: formatAge,
    formatGb: formatGb,
  };

  root.BoldGpuServers = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
