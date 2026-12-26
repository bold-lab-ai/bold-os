// Shared pure work-tracking engine (functions/work-metrics.js -> assets/js/work-metrics.js):
// session-stitching hours estimation, effective token weighting & deduplication,
// GitHub noise filtering, % of full-time expectations, overworking/underworking flags,
// telemetry heartbeat validation, and rule-based meeting summary fallback.
// Plain UMD with zero dependencies so both Node Cloud Functions and browser pages share it.
(function(root, factory){
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoldWorkMetrics = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  var DAY_MS = 86400000;
  var MIN_MS = 60000;

  var DEFAULT_SETTINGS = {
    defaultCapacityHours: 40,
    capacityByRole: {
      'PI': 40,
      'Principal Investigator': 40,
      'Adjunct': 10,
      'BOLD Fellow': 40,
      'Postdoc': 40,
      'Research Scientist': 40,
      'PhD student': 40,
      'Master student': 25,
      'Undergraduate': 15,
      'Visiting': 30,
      'Collaborator': 10,
      'Research Engineer': 40
    },
    overworkHoursRatio: 1.2,
    overworkSpikeRatio: 1.4,
    overworkConsecutiveWeeks: 2,
    overworkActiveDays: 6,
    overworkOffHoursPerWeek: 6,
    underworkFullTimePct: 50,
    underworkCommitmentRatio: 0.4,
    sessionGapMinutes: 20,
    tailBufferMinutes: 5,
    isolatedCommitCreditMinutes: 15,
    effectiveTokenWeights: {
      input: 1.0,
      output: 1.0,
      reasoning: 1.0,
      cacheWrite: 0.1,
      cacheRead: 0.02
    },
    summaryLeadHoursBeforeMeeting: 2,
    centralHosts: ['llm.bold-lab.ai']
  };

  function clamp(n, min, max, fallback){
    var x = Number(n);
    if (!Number.isFinite(x)) return fallback !== undefined ? fallback : min;
    return Math.min(max, Math.max(min, x));
  }
  function round1(n){ return Math.round((Number(n) || 0) * 10) / 10; }
  function round2(n){ return Math.round((Number(n) || 0) * 100) / 100; }
  function lower(s){ return String(s || '').trim().toLowerCase(); }

  function normalizeSettings(raw){
    raw = raw && typeof raw === 'object' ? raw : {};
    var capByRole = Object.assign({}, DEFAULT_SETTINGS.capacityByRole);
    if (raw.capacityByRole && typeof raw.capacityByRole === 'object') {
      Object.keys(raw.capacityByRole).forEach(function(k){
        var name = String(k || '').trim().slice(0, 60);
        if (name) capByRole[name] = round1(clamp(raw.capacityByRole[k], 0, 80, 40));
      });
    }
    var w = Object.assign({}, DEFAULT_SETTINGS.effectiveTokenWeights);
    if (raw.effectiveTokenWeights && typeof raw.effectiveTokenWeights === 'object') {
      ['input', 'output', 'reasoning', 'cacheWrite', 'cacheRead'].forEach(function(k){
        if (raw.effectiveTokenWeights[k] !== undefined) w[k] = round2(clamp(raw.effectiveTokenWeights[k], 0, 10, w[k]));
      });
    }
    var hosts = Array.isArray(raw.centralHosts)
      ? raw.centralHosts.map(function(h){ return String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); }).filter(Boolean).slice(0, 20)
      : DEFAULT_SETTINGS.centralHosts.slice();
    return {
      defaultCapacityHours: round1(clamp(raw.defaultCapacityHours, 5, 80, DEFAULT_SETTINGS.defaultCapacityHours)),
      capacityByRole: capByRole,
      overworkHoursRatio: round2(clamp(raw.overworkHoursRatio, 1.0, 2.5, DEFAULT_SETTINGS.overworkHoursRatio)),
      overworkSpikeRatio: round2(clamp(raw.overworkSpikeRatio, 1.1, 3.0, DEFAULT_SETTINGS.overworkSpikeRatio)),
      overworkConsecutiveWeeks: Math.round(clamp(raw.overworkConsecutiveWeeks, 1, 8, DEFAULT_SETTINGS.overworkConsecutiveWeeks)),
      overworkActiveDays: Math.round(clamp(raw.overworkActiveDays, 5, 7, DEFAULT_SETTINGS.overworkActiveDays)),
      overworkOffHoursPerWeek: round1(clamp(raw.overworkOffHoursPerWeek, 1, 40, DEFAULT_SETTINGS.overworkOffHoursPerWeek)),
      underworkFullTimePct: Math.round(clamp(raw.underworkFullTimePct, 5, 95, DEFAULT_SETTINGS.underworkFullTimePct)),
      underworkCommitmentRatio: round2(clamp(raw.underworkCommitmentRatio, 0.05, 0.95, DEFAULT_SETTINGS.underworkCommitmentRatio)),
      sessionGapMinutes: Math.round(clamp(raw.sessionGapMinutes, 5, 60, DEFAULT_SETTINGS.sessionGapMinutes)),
      tailBufferMinutes: Math.round(clamp(raw.tailBufferMinutes, 0, 15, DEFAULT_SETTINGS.tailBufferMinutes)),
      isolatedCommitCreditMinutes: Math.round(clamp(raw.isolatedCommitCreditMinutes, 5, 45, DEFAULT_SETTINGS.isolatedCommitCreditMinutes)),
      effectiveTokenWeights: w,
      summaryLeadHoursBeforeMeeting: Math.round(clamp(raw.summaryLeadHoursBeforeMeeting, 1, 24, DEFAULT_SETTINGS.summaryLeadHoursBeforeMeeting)),
      centralHosts: hosts
    };
  }

  // ---------- ISO 8601 week helpers ----------
  function isoWeekKey(ms){
    var d = new Date(typeof ms === 'number' ? ms : Date.now());
    var utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    var dayNum = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    var yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    var weekNo = Math.ceil((((utc - yearStart) / DAY_MS) + 1) / 7);
    return utc.getUTCFullYear() + '-W' + String(weekNo).padStart(2, '0');
  }

  function validWeekKey(k){
    return /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(String(k || ''));
  }

  // Monday 00:00:00.000 UTC .. Sunday 23:59:59.999 UTC for an ISO week key.
  function weekWindow(weekKey){
    var m = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
    if (!m) return null;
    var year = Number(m[1]), week = Number(m[2]);
    var jan4 = new Date(Date.UTC(year, 0, 4));
    var dow = jan4.getUTCDay() || 7;
    var mondayW1 = Date.UTC(year, 0, 4 - (dow - 1));
    var start = mondayW1 + (week - 1) * 7 * DAY_MS;
    var end = start + 7 * DAY_MS - 1;
    var days = [];
    for (var i = 0; i < 7; i++) {
      days.push(new Date(start + i * DAY_MS).toISOString().slice(0, 10));
    }
    return { weekKey: weekKey, start: start, end: end, days: days };
  }

  function prevWeekKeys(weekKey, count){
    var win = weekWindow(weekKey);
    if (!win) return [];
    var out = [];
    for (var i = 0; i < count; i++) {
      out.push(isoWeekKey(win.start - i * 7 * DAY_MS));
    }
    return out;
  }

  function dayKey(ms){
    return new Date(ms).toISOString().slice(0, 10);
  }

  // ---------- GitHub filtering ----------
  var IGNORED_FILES = [
    /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|uv\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/i,
    /\.min\.(js|css|mjs)$/i,
    /\.(png|jpe?g|gif|webp|ico|pdf|zip|tar|gz|woff2?|ttf|eot|mp4|mov|pt|pth|ckpt|safetensors|onnx|bin|parquet|arrow|h5)$/i,
    /(^|\/)(dist|build|vendor|node_modules|\.next|__pycache__)\//i
  ];
  function isIgnoredPath(filePath){
    var p = String(filePath || '').trim();
    if (!p) return false;
    for (var i = 0; i < IGNORED_FILES.length; i++) {
      if (IGNORED_FILES[i].test(p)) return true;
    }
    return false;
  }

  function isBotLogin(login){
    var s = lower(login);
    if (!s) return false;
    return /\[bot\]$/.test(s) || s === 'dependabot' || s === 'github-actions' || s === 'renovate' || s === 'codecov';
  }

  // ---------- Token math & deduplication ----------
  function emptyTokens(){
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, effective: 0 };
  }

  function effectiveTokens(tokens, weights){
    var t = tokens || {};
    var w = weights || DEFAULT_SETTINGS.effectiveTokenWeights;
    var input = Math.max(0, Number(t.input) || 0);
    var output = Math.max(0, Number(t.output) || 0);
    var reasoning = Math.max(0, Number(t.reasoning) || 0);
    var cacheWrite = Math.max(0, Number(t.cacheWrite) || 0);
    var cacheRead = Math.max(0, Number(t.cacheRead) || 0);
    return Math.round(
      input * (w.input !== undefined ? w.input : 1) +
      output * (w.output !== undefined ? w.output : 1) +
      reasoning * (w.reasoning !== undefined ? w.reasoning : 1) +
      cacheWrite * (w.cacheWrite !== undefined ? w.cacheWrite : 0.1) +
      cacheRead * (w.cacheRead !== undefined ? w.cacheRead : 0.02)
    );
  }

  function addTokens(acc, add, weights){
    var t = add || {};
    acc.input += Math.max(0, Math.round(Number(t.input) || 0));
    acc.output += Math.max(0, Math.round(Number(t.output) || 0));
    acc.cacheRead += Math.max(0, Math.round(Number(t.cacheRead) || 0));
    acc.cacheWrite += Math.max(0, Math.round(Number(t.cacheWrite) || 0));
    acc.reasoning += Math.max(0, Math.round(Number(t.reasoning) || 0));
    acc.effective = effectiveTokens(acc, weights);
    return acc;
  }

  // Deduplicates local records that routed through a centrally-tracked host (e.g. llm.bold-lab.ai)
  // when a central record already exists for (email, day, model). Local records still keep their
  // humanTurnMinutes and pid attribution; only their token counts are skipped in totals.
  function deduplicateTelemetry(records, centralHosts){
    var hostSet = {};
    (centralHosts || DEFAULT_SETTINGS.centralHosts).forEach(function(h){
      var k = lower(h);
      if (k) hostSet[k] = true;
    });
    var centralKeys = {};
    (records || []).forEach(function(r){
      if (r && r.source === 'central') {
        centralKeys[lower(r.email) + '|' + String(r.day || '') + '|' + lower(r.model)] = true;
      }
    });
    return (records || []).map(function(r){
      if (!r) return null;
      var host = lower(r.endpointHost);
      var key = lower(r.email) + '|' + String(r.day || '') + '|' + lower(r.model);
      var dup = Boolean(r.source === 'local' && host && hostSet[host] && centralKeys[key]);
      return Object.assign({}, r, { skipTokensForTotals: dup });
    }).filter(Boolean);
  }

  // ---------- Session-stitching hours estimation ----------
  // Events: [{ atMs: number, pid: string, kind: 'turn'|'github'|'board' }]
  // tzOffsetMin: member's local UTC offset in minutes (optional, defaults to 0 / UTC)
  function stitchSessions(events, settings, tzOffsetMin){
    var cfg = normalizeSettings(settings);
    var gapMs = cfg.sessionGapMinutes * MIN_MS;
    var tailMs = cfg.tailBufferMinutes * MIN_MS;
    var isolatedMs = cfg.isolatedCommitCreditMinutes * MIN_MS;
    var tzMs = (Number.isFinite(Number(tzOffsetMin)) ? Number(tzOffsetMin) : 0) * MIN_MS;

    var sorted = (events || []).filter(function(e){ return e && Number.isFinite(Number(e.atMs)); })
      .map(function(e){ return { atMs: Number(e.atMs), pid: String(e.pid || 'external'), kind: e.kind || 'github' }; })
      .sort(function(a, b){ return a.atMs - b.atMs; });

    if (!sorted.length) {
      return { totalMinutes: 0, totalHours: 0, byProjectMinutes: {}, activeDays: 0, offHoursMinutes: 0, weekendMinutes: 0, sessions: 0 };
    }

    // Group into raw clusters separated by > gapMs.
    var clusters = [];
    var cur = [sorted[0]];
    for (var i = 1; i < sorted.length; i++) {
      if (sorted[i].atMs - cur[cur.length - 1].atMs <= gapMs) cur.push(sorted[i]);
      else { clusters.push(cur); cur = [sorted[i]]; }
    }
    clusters.push(cur);

    // Convert each cluster to a bounded interval [start, end], avoiding overlap with previous interval.
    var intervals = [];
    clusters.forEach(function(cl){
      var first = cl[0].atMs, last = cl[cl.length - 1].atMs;
      var start, end;
      if (cl.length === 1) {
        var credit = cl[0].kind === 'turn' ? Math.max(tailMs, 5 * MIN_MS) : isolatedMs;
        start = first - credit;
        end = first;
      } else {
        var hasTurnOrMeeting = cl.some(function(e){ return e.kind === 'turn' || e.kind === 'meeting'; });
        var endsWithMeeting = cl[cl.length - 1].kind === 'meeting';
        start = hasTurnOrMeeting ? first : first - Math.min(isolatedMs, gapMs);
        end = endsWithMeeting ? last : last + tailMs;
      }
      if (intervals.length && start < intervals[intervals.length - 1].end) {
        start = intervals[intervals.length - 1].end;
      }
      if (end > start) {
        var counts = {};
        cl.forEach(function(e){ counts[e.pid] = (counts[e.pid] || 0) + 1; });
        intervals.push({ start: start, end: end, counts: counts, totalEvents: cl.length });
      }
    });

    var totalMinutes = 0;
    var byProjectMinutes = {};
    var daySet = {};
    var offHoursMinutes = 0;
    var weekendMinutes = 0;

    intervals.forEach(function(iv){
      var mins = (iv.end - iv.start) / MIN_MS;
      totalMinutes += mins;
      Object.keys(iv.counts).forEach(function(pid){
        var share = mins * (iv.counts[pid] / iv.totalEvents);
        byProjectMinutes[pid] = (byProjectMinutes[pid] || 0) + share;
      });
      // Sample midpoint (and 30-min steps for long sessions) for local day / off-hours / weekend accounting.
      var stepMs = 15 * MIN_MS;
      var chunks = Math.max(1, Math.ceil((iv.end - iv.start) / stepMs));
      var chunkMin = mins / chunks;
      for (var c = 0; c < chunks; c++) {
        var tLocal = new Date(iv.start + (c + 0.5) * ((iv.end - iv.start) / chunks) + tzMs);
        var dStr = tLocal.toISOString().slice(0, 10);
        daySet[dStr] = true;
        var dow = tLocal.getUTCDay(); // 0=Sun, 6=Sat
        var hr = tLocal.getUTCHours();
        if (dow === 0 || dow === 6) weekendMinutes += chunkMin;
        else if (hr >= 22 || hr < 6) offHoursMinutes += chunkMin;
      }
    });

    Object.keys(byProjectMinutes).forEach(function(k){
      byProjectMinutes[k] = round1(byProjectMinutes[k]);
    });

    return {
      totalMinutes: round1(totalMinutes),
      totalHours: round1(totalMinutes / 60),
      byProjectMinutes: byProjectMinutes,
      activeDays: Object.keys(daySet).length,
      offHoursMinutes: round1(offHoursMinutes),
      weekendMinutes: round1(weekendMinutes),
      sessions: intervals.length
    };
  }

  function dayMinuteToMs(dayStr, minuteOfDay){
    var base = Date.parse(dayStr + 'T00:00:00Z');
    if (!Number.isFinite(base)) return null;
    return base + clamp(minuteOfDay, 0, 1439, 0) * MIN_MS;
  }

  // ---------- Automatic Meeting Hours (project meetings, supervision, lab series) ----------
  // `meeting` follows BOLD.OS normalizeMeeting: { day: 'MO'..'SU', time: 'HH:MM', minutes: 15..240, every: 1..4, until?: 'YYYY-MM-DD' }.
  // Returns { occurs: bool, minutes: number, startMs: number, endMs: number } for the ISO week `weekKey`.
  var WEEKDAY_OFFSET = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };
  function meetingInWeek(meeting, weekKey, anchorStartIso){
    if (!meeting || typeof meeting !== 'object') return { occurs: false, minutes: 0, startMs: 0, endMs: 0 };
    var mins = Math.round(clamp(meeting.minutes, 0, 240, 0));
    var off = WEEKDAY_OFFSET[String(meeting.day || '').toUpperCase()];
    var tm = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(meeting.time || ''));
    var win = weekWindow(weekKey);
    if (!mins || off === undefined || !tm || !win) return { occurs: false, minutes: 0, startMs: 0, endMs: 0 };

    var dayStr = win.days[off];
    if (meeting.until && /^\d{4}-\d{2}-\d{2}$/.test(meeting.until) && dayStr > meeting.until) {
      return { occurs: false, minutes: 0, startMs: 0, endMs: 0 };
    }
    var every = Math.max(1, Math.min(4, Math.round(Number(meeting.every) || 1)));
    if (every > 1) {
      var anchorMs = anchorStartIso ? Date.parse(String(anchorStartIso)) : NaN;
      var targetMs = Date.parse(dayStr + 'T12:00:00Z');
      if (Number.isFinite(anchorMs)) {
        var weeksDiff = Math.round((targetMs - anchorMs) / (7 * DAY_MS));
        if (weeksDiff < 0 || weeksDiff % every !== 0) return { occurs: false, minutes: 0, startMs: 0, endMs: 0 };
      } else {
        var wkNum = Number(String(weekKey).slice(-2)) || 1;
        if (wkNum % every !== 0) return { occurs: false, minutes: 0, startMs: 0, endMs: 0 };
      }
    }
    var startMs = Date.parse(dayStr + 'T00:00:00Z') + (Number(tm[1]) * 60 + Number(tm[2])) * MIN_MS;
    return { occurs: true, minutes: mins, startMs: startMs, endMs: startMs + mins * MIN_MS };
  }

  // Expands a meeting occurrence into event timestamps (every 15 min) so session-stitching
  // merges overlapping work & meetings without double-counting wall-clock minutes.
  function meetingToEvents(meeting, weekKey, pid, anchorStartIso){
    var m = meetingInWeek(meeting, weekKey, anchorStartIso);
    if (!m.occurs || !m.minutes) return { minutes: 0, events: [] };
    var events = [];
    // Emit start and end minus tail buffer so stitched interval duration equals m.minutes
    events.push({ atMs: m.startMs, pid: pid, kind: 'meeting' });
    for (var t = m.startMs + 15 * MIN_MS; t < m.endMs; t += 15 * MIN_MS) {
      events.push({ atMs: t, pid: pid, kind: 'meeting' });
    }
    if (m.endMs > m.startMs) events.push({ atMs: m.endMs, pid: pid, kind: 'meeting' });
    return { minutes: m.minutes, events: events };
  }

  // ---------- Project Weekly Rollup ----------
  // params: { weekKey, pid, members: [{ email, name, roles, committedHours, githubLinked }],
  //   githubDaily: [...], telemetryRaw: [...], boardCards: [...], settings }
  function computeProjectWeekly(params){
    var cfg = normalizeSettings(params.settings);
    var win = weekWindow(params.weekKey) || weekWindow(isoWeekKey(Date.now()));
    var pid = String(params.pid || '');
    var deduped = deduplicateTelemetry(params.telemetryRaw || [], cfg.centralHosts);

    var byEmail = {};
    function ensure(email, meta){
      var e = lower(email);
      if (!e) return null;
      if (!byEmail[e]) {
        byEmail[e] = {
          email: e,
          name: (meta && meta.name) || e.split('@')[0],
          roles: (meta && Array.isArray(meta.roles) ? meta.roles : []),
          committedHours: round1(Number(meta && meta.committedHours) || 0),
          github: { commits: 0, prsOpened: 0, prsMerged: 0, prsReviewed: 0, reviewComments: 0, issuesClosed: 0, linesAdded: 0, linesDeleted: 0 },
          board: { cardsDone: 0, cardsMoved: 0 },
          tokens: emptyTokens(),
          autonomousMinutes: 0,
          events: [],
          telemetry: {
            githubLinked: !!(meta && meta.githubLinked),
            tokenReporterActive: !!(meta && meta.tokenReporterActive)
          }
        };
      } else if (meta) {
        if (meta.name) byEmail[e].name = meta.name;
        if (Array.isArray(meta.roles) && meta.roles.length) byEmail[e].roles = meta.roles;
        if (meta.committedHours !== undefined) byEmail[e].committedHours = round1(Number(meta.committedHours) || 0);
        if (meta.githubLinked) byEmail[e].telemetry.githubLinked = true;
        if (meta.tokenReporterActive) byEmail[e].telemetry.tokenReporterActive = true;
      }
      return byEmail[e];
    }

    (params.members || []).forEach(function(m){ ensure(m.email, m); });

    var prsOpenSet = {};
    (params.githubDaily || []).forEach(function(dayDoc){
      if (!dayDoc || !dayDoc.day) return;
      var bm = dayDoc.byMember || {};
      Object.keys(bm).forEach(function(email){
        var rec = ensure(email);
        if (!rec) return;
        var g = bm[email] || {};
        rec.telemetry.githubLinked = true;
        rec.github.commits += Number(g.commits) || 0;
        rec.github.prsOpened += Number(g.prsOpened) || 0;
        rec.github.prsMerged += Number(g.prsMerged) || 0;
        rec.github.prsReviewed += Number(g.prsReviewed) || 0;
        rec.github.reviewComments += Number(g.reviewComments) || 0;
        rec.github.issuesClosed += Number(g.issuesClosed) || 0;
        rec.github.linesAdded += Number(g.linesAdded) || 0;
        rec.github.linesDeleted += Number(g.linesDeleted) || 0;
        (g.eventMinutes || []).forEach(function(min){
          var at = dayMinuteToMs(dayDoc.day, min);
          if (at !== null) rec.events.push({ atMs: at, pid: pid, kind: 'github' });
        });
      });
      (dayDoc.artifacts || []).forEach(function(a){
        if (a && a.kind === 'pr' && a.state === 'open' && a.ref) prsOpenSet[a.ref] = true;
      });
    });

    deduped.forEach(function(t){
      if (!t || (pid && t.pid && t.pid !== pid)) return;
      var rec = ensure(t.email);
      if (!rec) return;
      rec.telemetry.tokenReporterActive = true;
      if (!t.skipTokensForTotals) addTokens(rec.tokens, t.tokens, cfg.effectiveTokenWeights);
      rec.autonomousMinutes += Math.max(0, Number(t.autonomousMinutes) || 0);
      (t.humanTurnMinutes || []).forEach(function(min){
        var at = dayMinuteToMs(t.day, min);
        if (at !== null) rec.events.push({ atMs: at, pid: pid, kind: 'turn' });
      });
    });

    (params.boardCards || []).forEach(function(card){
      if (!card) return;
      var moved = Number(card.movedAt || card.updatedAt || 0);
      if (moved < win.start || moved > win.end) return;
      var people = Array.isArray(card.assigneeEmails) && card.assigneeEmails.length
        ? card.assigneeEmails : (card.by && card.by.email ? [card.by.email] : []);
      people.forEach(function(email){
        var rec = ensure(email);
        if (!rec) return;
        rec.board.cardsMoved += 1;
        if (card.column === 'done') rec.board.cardsDone += 1;
        rec.events.push({ atMs: moved, pid: pid, kind: 'board' });
      });
    });

    var projectMeeting = params.meeting ? meetingToEvents(params.meeting, win.weekKey, pid, params.meetingAnchor) : { minutes: 0, events: [] };
    var projectMeetingHours = round1(projectMeeting.minutes / 60);

    var totals = {
      committedHours: 0,
      observedHours: 0,
      meetingHours: 0,
      staffingDeliveryPct: 0,
      committedFte: 0,
      observedFte: 0,
      activeMembers: 0,
      totalMembers: 0,
      commits: 0,
      prsMerged: 0,
      prsOpen: Object.keys(prsOpenSet).length,
      prsReviewed: 0,
      cardsDone: 0,
      tokens: emptyTokens()
    };

    var outMembers = {};
    Object.keys(byEmail).sort().forEach(function(email){
      var rec = byEmail[email];
      var workEvents = rec.events.slice();
      var memberMeetingHours = projectMeetingHours;
      var combinedEvents = projectMeeting.events.length ? workEvents.concat(projectMeeting.events) : workEvents;
      var stitched = stitchSessions(combinedEvents, cfg, 0);
      var observedHours = stitched.totalHours;
      var commitmentPct = rec.committedHours > 0 ? Math.round((observedHours / rec.committedHours) * 100) : (observedHours > 0 ? 100 : 0);
      var isActive = (workEvents.length > 0) || rec.github.commits > 0 || rec.github.prsMerged > 0 || rec.github.prsReviewed > 0 || rec.tokens.effective > 0 || rec.board.cardsDone > 0 || memberMeetingHours > 0;

      totals.totalMembers += 1;
      if (isActive) totals.activeMembers += 1;
      totals.committedHours = round1(totals.committedHours + rec.committedHours);
      totals.observedHours = round1(totals.observedHours + observedHours);
      totals.meetingHours = round1(totals.meetingHours + memberMeetingHours);
      totals.commits += rec.github.commits;
      totals.prsMerged += rec.github.prsMerged;
      totals.prsReviewed += rec.github.prsReviewed;
      totals.cardsDone += rec.board.cardsDone;
      addTokens(totals.tokens, rec.tokens, cfg.effectiveTokenWeights);

      outMembers[email] = {
        name: rec.name,
        roles: rec.roles,
        committedHours: rec.committedHours,
        observedHours: observedHours,
        meetingHours: memberMeetingHours,
        commitmentPct: commitmentPct,
        activeDays: stitched.activeDays,
        github: rec.github,
        board: rec.board,
        tokens: rec.tokens,
        autonomousMinutes: Math.round(rec.autonomousMinutes),
        telemetry: rec.telemetry
      };
    });

    totals.staffingDeliveryPct = totals.committedHours > 0 ? Math.round((totals.observedHours / totals.committedHours) * 100) : (totals.observedHours > 0 ? 100 : 0);
    totals.committedFte = round2(totals.committedHours / cfg.defaultCapacityHours);
    totals.observedFte = round2(totals.observedHours / cfg.defaultCapacityHours);

    return {
      weekKey: win.weekKey,
      windowStart: win.start,
      windowEnd: win.end,
      updatedAt: Number(params.now) || Date.now(),
      totals: totals,
      members: outMembers
    };
  }

  // ---------- Cross-Project Member Weekly Rollup & % Full-Time Expectations ----------
  // params: { email, name, role, capacityOverride, supervisors, weekKey, tzOffsetMin,
  //   projectCommitments: [{ pid, title, committedHours }],
  //   events: [{ atMs, pid, kind }],
  //   projectStats: { [pid]: { commits, prsMerged, prsReviewed, linesAdded, linesDeleted, tokens } },
  //   externalTokens, externalReposCount,
  //   telemetry: { githubLinked, localReporterActive, centralActive, lastHeartbeatAt },
  //   priorWeeks: [{ totalObservedHours, activeDays, offHoursMinutes, weekendMinutes, fullTimePct }] (most recent first, up to 3),
  //   settings, now }
  function computeMemberWeekly(params){
    var cfg = normalizeSettings(params.settings);
    var email = lower(params.email);
    var role = String(params.role || '').trim();
    var cap = Number.isFinite(Number(params.capacityOverride)) && Number(params.capacityOverride) > 0
      ? round1(Number(params.capacityOverride))
      : (cfg.capacityByRole[role] !== undefined ? cfg.capacityByRole[role] : cfg.defaultCapacityHours);

    // Expand recurring meetings (project meetings, supervision meetings, lab series)
    // into timestamped events so meeting attendance counts toward % of full-time expectations
    // without double-counting overlapping wall-clock minutes.
    var meetingMeta = { projectHours: 0, supervisionHours: 0, labSeriesHours: 0, totalHours: 0, count: 0 };
    var allEvents = (params.events || []).slice();
    (params.meetings || []).forEach(function(mt){
      if (!mt || !mt.meeting) return;
      var kind = mt.kind === 'project' ? 'project' : mt.kind === 'supervision' ? 'supervision' : 'lab';
      var bucketPid = kind === 'project' && mt.pid ? mt.pid : '__meetings__';
      var exp = meetingToEvents(mt.meeting, params.weekKey, bucketPid, mt.anchor);
      if (!exp.minutes) return;
      var hrs = round1(exp.minutes / 60);
      meetingMeta.count += 1;
      if (kind === 'project') meetingMeta.projectHours = round1(meetingMeta.projectHours + hrs);
      else if (kind === 'supervision') meetingMeta.supervisionHours = round1(meetingMeta.supervisionHours + hrs);
      else meetingMeta.labSeriesHours = round1(meetingMeta.labSeriesHours + hrs);
      meetingMeta.totalHours = round1(meetingMeta.totalHours + hrs);
      exp.events.forEach(function(ev){ allEvents.push(ev); });
    });

    var stitched = stitchSessions(allEvents, cfg, params.tzOffsetMin || 0);
    var totalObservedHours = stitched.totalHours;

    var projectsMap = {};
    (params.projectCommitments || []).forEach(function(p){
      if (!p || !p.pid) return;
      projectsMap[p.pid] = {
        pid: p.pid,
        title: String(p.title || 'Untitled'),
        committedHours: round1(Number(p.committedHours) || 0),
        observedHours: 0,
        tokensEffective: 0,
        commits: 0,
        prsMerged: 0,
        prsReviewed: 0
      };
    });

    var externalHours = 0;
    var nonProjectMeetingHours = 0;
    Object.keys(stitched.byProjectMinutes).forEach(function(pid){
      var hrs = round1(stitched.byProjectMinutes[pid] / 60);
      if (pid === '__meetings__') {
        nonProjectMeetingHours = round1(nonProjectMeetingHours + hrs);
      } else if (pid === 'external' || pid === 'unassigned') {
        externalHours = round1(externalHours + hrs);
      } else {
        if (!projectsMap[pid]) {
          projectsMap[pid] = { pid: pid, title: pid, committedHours: 0, observedHours: 0, tokensEffective: 0, commits: 0, prsMerged: 0, prsReviewed: 0 };
        }
        projectsMap[pid].observedHours = round1(projectsMap[pid].observedHours + hrs);
      }
    });

    var totalsGh = { commits: 0, prsMerged: 0, prsReviewed: 0, linesAdded: 0, linesDeleted: 0 };
    var totalsTok = emptyTokens();
    var pStats = params.projectStats || {};
    Object.keys(pStats).forEach(function(pid){
      var s = pStats[pid] || {};
      totalsGh.commits += Number(s.commits) || 0;
      totalsGh.prsMerged += Number(s.prsMerged) || 0;
      totalsGh.prsReviewed += Number(s.prsReviewed) || 0;
      totalsGh.linesAdded += Number(s.linesAdded) || 0;
      totalsGh.linesDeleted += Number(s.linesDeleted) || 0;
      var tokEff = 0;
      if (s.tokens) {
        addTokens(totalsTok, s.tokens, cfg.effectiveTokenWeights);
        tokEff = effectiveTokens(s.tokens, cfg.effectiveTokenWeights);
      }
      if (projectsMap[pid]) {
        projectsMap[pid].commits += Number(s.commits) || 0;
        projectsMap[pid].prsMerged += Number(s.prsMerged) || 0;
        projectsMap[pid].prsReviewed += Number(s.prsReviewed) || 0;
        projectsMap[pid].tokensEffective += tokEff;
      }
    });

    var extTokEff = 0;
    if (params.externalTokens) {
      addTokens(totalsTok, params.externalTokens, cfg.effectiveTokenWeights);
      extTokEff = effectiveTokens(params.externalTokens, cfg.effectiveTokenWeights);
    }

    var projects = Object.keys(projectsMap).map(function(k){ return projectsMap[k]; })
      .sort(function(a, b){ return b.observedHours - a.observedHours || b.committedHours - a.committedHours || a.title.localeCompare(b.title); });

    var totalCommittedHours = round1(projects.reduce(function(sum, p){ return sum + p.committedHours; }, 0));

    var prior = Array.isArray(params.priorWeeks) ? params.priorWeeks.slice(0, 3) : [];
    var allHours = [totalObservedHours].concat(prior.map(function(w){ return Number(w && w.totalObservedHours) || 0; }));
    var rolling4wkHours = round1(allHours.reduce(function(a, b){ return a + b; }, 0) / allHours.length);

    var fullTimePct = cap > 0 ? Math.round((totalObservedHours / cap) * 100) : 0;
    var rolling4wkFullTimePct = cap > 0 ? Math.round((rolling4wkHours / cap) * 100) : 0;
    var committedFullTimePct = cap > 0 ? Math.round((totalCommittedHours / cap) * 100) : 0;
    var overCommitted = cap > 0 && totalCommittedHours > cap * 1.1;

    var tel = params.telemetry || {};
    var telemetry = {
      githubLinked: !!tel.githubLinked,
      localReporterActive: !!tel.localReporterActive,
      centralActive: !!tel.centralActive,
      lastHeartbeatAt: Number(tel.lastHeartbeatAt) || 0
    };
    var hasTokenSource = telemetry.localReporterActive || telemetry.centralActive;
    var telemetryComplete = telemetry.githubLinked && hasTokenSource;

    // Classification & human-readable flagReasons.
    var overworkThresholdH = cap * cfg.overworkHoursRatio;
    var spikeThresholdH = cap * cfg.overworkSpikeRatio;
    var offHoursH = round1((stitched.offHoursMinutes + stitched.weekendMinutes) / 60);

    var prev1 = prior[0] || null;
    var prevOverHours = prev1 && Number(prev1.totalObservedHours) > overworkThresholdH;
    var prevManyDays = prev1 && Number(prev1.activeDays) >= cfg.overworkActiveDays;
    var prevOffHours = prev1 && ((Number(prev1.offHoursMinutes) || 0) + (Number(prev1.weekendMinutes) || 0)) / 60 >= cfg.overworkOffHoursPerWeek;

    var flagReasons = [];
    var workloadFlag = 'on_track';

    var isSustainedOver = totalObservedHours > overworkThresholdH && (cfg.overworkConsecutiveWeeks <= 1 || prevOverHours);
    var isSpikeOver = totalObservedHours > spikeThresholdH;
    var isSustainedDays = stitched.activeDays >= cfg.overworkActiveDays && (cfg.overworkConsecutiveWeeks <= 1 || prevManyDays);
    var isSustainedOff = offHoursH >= cfg.overworkOffHoursPerWeek && (cfg.overworkConsecutiveWeeks <= 1 || prevOffHours);

    if (cap > 0 && (isSustainedOver || isSpikeOver || isSustainedDays || isSustainedOff)) {
      workloadFlag = 'overworking';
      if (isSustainedOver || isSpikeOver) {
        flagReasons.push('Observed ' + totalObservedHours + ' h (' + fullTimePct + '% of ' + cap + ' h target; 4-wk avg ' + rolling4wkFullTimePct + '%)');
      }
      if (isSustainedDays) flagReasons.push('Active ' + stitched.activeDays + ' of 7 days');
      if (isSustainedOff) flagReasons.push(offHoursH + ' h worked late night / weekend');
    } else if (!telemetryComplete && (fullTimePct < cfg.underworkFullTimePct || (totalCommittedHours > 0 && totalObservedHours < totalCommittedHours * cfg.underworkCommitmentRatio))) {
      workloadFlag = 'incomplete_telemetry';
      if (!telemetry.githubLinked) flagReasons.push('GitHub account not linked on BOLD.OS');
      if (!hasTokenSource) flagReasons.push('Local coding-agent reporter not connected yet');
    } else if (cap > 0 && (
      (fullTimePct < cfg.underworkFullTimePct && rolling4wkFullTimePct < cfg.underworkFullTimePct) ||
      (totalCommittedHours > 0 && totalObservedHours < totalCommittedHours * cfg.underworkCommitmentRatio && rolling4wkHours < totalCommittedHours * cfg.underworkCommitmentRatio)
    )) {
      workloadFlag = 'underworking';
      flagReasons.push('Observed ' + fullTimePct + '% of ' + cap + ' h full-time expectation (4-wk avg ' + rolling4wkFullTimePct + '%)');
      if (totalCommittedHours > 0) {
        flagReasons.push('Logged ' + totalObservedHours + ' h against ' + totalCommittedHours + ' h declared across projects');
      }
    } else {
      workloadFlag = 'on_track';
      flagReasons.push(fullTimePct + '% of ' + cap + ' h full-time expectation (' + stitched.activeDays + ' active days)');
    }

    var supervisors = Array.isArray(params.supervisors)
      ? params.supervisors.map(lower).filter(function(e, idx, arr){ return e && e !== email && arr.indexOf(e) === idx; })
      : [];

    return {
      weekKey: params.weekKey,
      email: email,
      name: String(params.name || email.split('@')[0]),
      role: role,
      supervisors: supervisors,
      updatedAt: Number(params.now) || Date.now(),
      capacityHours: cap,
      totalCommittedHours: totalCommittedHours,
      totalObservedHours: totalObservedHours,
      rolling4wkHours: rolling4wkHours,
      fullTimePct: fullTimePct,
      rolling4wkFullTimePct: rolling4wkFullTimePct,
      committedFullTimePct: committedFullTimePct,
      overCommitted: overCommitted,
      activeDays: stitched.activeDays,
      offHoursMinutes: stitched.offHoursMinutes,
      weekendMinutes: stitched.weekendMinutes,
      tokens: totalsTok,
      github: totalsGh,
      projects: projects,
      meetingsBucket: Object.assign(meetingMeta, { nonProjectHours: nonProjectMeetingHours }),
      externalBucket: {
        observedHours: externalHours,
        tokensEffective: extTokEff,
        reposCount: Math.max(0, Number(params.externalReposCount) || 0)
      },
      telemetry: telemetry,
      workloadFlag: workloadFlag,
      flagReasons: flagReasons
    };
  }

  // ---------- Telemetry Heartbeat Validation (for workTelemetryHeartbeat) ----------
  var VALID_TOOLS = ['claude-code', 'codex', 'cursor', 'antigravity', 'jude', 'api', 'other'];
  var MAX_RECORDS = 50;
  var MAX_MINUTES = 1440;

  function sanitizeHeartbeatPayload(body, now){
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, error: 'Body must be a JSON object.' };
    }
    var rawList = Array.isArray(body.records) ? body.records : (body.day ? [body] : null);
    if (!rawList || !rawList.length) return { ok: false, error: 'Include at least one telemetry record.' };
    if (rawList.length > MAX_RECORDS) return { ok: false, error: 'At most ' + MAX_RECORDS + ' records per request.' };

    var records = [];
    for (var i = 0; i < rawList.length; i++) {
      var r = rawList[i];
      if (!r || typeof r !== 'object') return { ok: false, error: 'Record ' + i + ' must be an object.' };
      var day = String(r.day || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: 'Record ' + i + ' needs day as YYYY-MM-DD.' };
      var dayMs = Date.parse(day + 'T12:00:00Z');
      if (!Number.isFinite(dayMs) || Math.abs((now || Date.now()) - dayMs) > 45 * DAY_MS) {
        return { ok: false, error: 'Record ' + i + ' day must be within the last 45 days.' };
      }
      var tool = lower(r.tool);
      if (VALID_TOOLS.indexOf(tool) < 0) tool = 'other';
      var model = String(r.model || 'unknown').trim().slice(0, 120);
      var endpointHost = lower(r.endpointHost).replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 120);
      var repoKey = String(r.repoKey || 'unassigned').trim().slice(0, 160);
      if (!/^(?:unassigned|ext:[a-f0-9]{6,16}|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.test(repoKey)) {
        repoKey = 'unassigned';
      }
      var t = r.tokens && typeof r.tokens === 'object' ? r.tokens : r;
      var tokens = {
        input: Math.round(clamp(t.input !== undefined ? t.input : t.inputTokens, 0, 500000000, 0)),
        output: Math.round(clamp(t.output !== undefined ? t.output : t.outputTokens, 0, 200000000, 0)),
        cacheRead: Math.round(clamp(t.cacheRead !== undefined ? t.cacheRead : t.cacheReadTokens, 0, 2000000000, 0)),
        cacheWrite: Math.round(clamp(t.cacheWrite !== undefined ? t.cacheWrite : t.cacheWriteTokens, 0, 500000000, 0)),
        reasoning: Math.round(clamp(t.reasoning !== undefined ? t.reasoning : t.reasoningTokens, 0, 200000000, 0))
      };
      var seenMin = {};
      var turnMinutes = [];
      (Array.isArray(r.humanTurnMinutes) ? r.humanTurnMinutes : []).slice(0, MAX_MINUTES).forEach(function(m){
        var x = Math.round(Number(m));
        if (Number.isInteger(x) && x >= 0 && x <= 1439 && !seenMin[x]) {
          seenMin[x] = true;
          turnMinutes.push(x);
        }
      });
      turnMinutes.sort(function(a, b){ return a - b; });
      var autonomousMinutes = Math.round(clamp(r.autonomousMinutes, 0, 1440, 0));

      records.push({
        day: day,
        weekKey: isoWeekKey(dayMs),
        source: 'local',
        tool: tool,
        endpointHost: endpointHost,
        model: model,
        repoKey: repoKey,
        tokens: tokens,
        humanTurnMinutes: turnMinutes,
        autonomousMinutes: autonomousMinutes
      });
    }
    return { ok: true, records: records };
  }

  // ---------- Deterministic Rule-Based Meeting Summary (Fallback + Grounding) ----------
  function buildRuleBasedSummary(projectTitle, weeklyMetric, artifacts, weekKey){
    var wm = weeklyMetric || { totals: {}, members: {} };
    var tot = wm.totals || {};
    var arts = Array.isArray(artifacts) ? artifacts : [];
    var mergedPrs = arts.filter(function(a){ return a && a.kind === 'pr' && a.state === 'merged'; });
    var openPrs = arts.filter(function(a){ return a && a.kind === 'pr' && a.state === 'open'; });
    var commits = arts.filter(function(a){ return a && a.kind === 'commit_group'; });

    var headline = (tot.prsMerged || 0) + ' PR' + ((tot.prsMerged || 0) === 1 ? '' : 's') + ' merged and ' +
      (tot.commits || 0) + ' commit' + ((tot.commits || 0) === 1 ? '' : 's') + ' across ' +
      (tot.activeMembers || 0) + ' of ' + (tot.totalMembers || 0) + ' members (' +
      (tot.observedHours || 0) + 'h observed vs ' + (tot.committedHours || 0) + 'h committed, ' +
      (tot.staffingDeliveryPct || 0) + '%).';

    var highlights = mergedPrs.slice(0, 5).map(function(p){
      return { text: 'Merged: ' + String(p.title || p.ref || 'PR').slice(0, 180), refs: p.ref ? [p.ref] : [] };
    });
    if (!highlights.length && commits.length) {
      commits.slice(0, 4).forEach(function(c){
        highlights.push({ text: String(c.title || 'Commits pushed').slice(0, 180), refs: c.ref ? [c.ref] : [] });
      });
    }
    if (!highlights.length) {
      highlights.push({ text: 'No merged PRs or commit groups recorded in ' + (weekKey || wm.weekKey || 'this week') + '.', refs: [] });
    }

    var attention = [];
    var nowMs = wm.updatedAt || Date.now();
    openPrs.forEach(function(p){
      var ageDays = p.at ? Math.floor((nowMs - p.at) / DAY_MS) : 0;
      if (ageDays >= 3) {
        attention.push({ kind: 'stale_pr', text: String(p.ref || 'PR') + ' (“' + String(p.title || '').slice(0, 90) + '”) has been open for ' + ageDays + ' days.', ref: p.ref || '' });
      }
    });
    if ((tot.committedHours || 0) > 0 && (tot.staffingDeliveryPct || 0) < 60) {
      attention.push({ kind: 'staffing_gap', text: 'Observed ' + (tot.observedHours || 0) + 'h against ' + tot.committedHours + 'h committed (' + (tot.staffingDeliveryPct || 0) + '% of planned staffing).' });
    }

    var memberEmails = Object.keys(wm.members || {}).sort(function(a, b){
      return (wm.members[b].observedHours || 0) - (wm.members[a].observedHours || 0);
    });
    var membersOut = memberEmails.map(function(email){
      var m = wm.members[email];
      var myArts = arts.filter(function(a){ return a && (lower(a.author) === email || (Array.isArray(a.reviewers) && a.reviewers.map(lower).indexOf(email) >= 0)); });
      var accomplishments = [];
      myArts.slice(0, 5).forEach(function(a){
        if (lower(a.author) === email) {
          var verb = a.kind === 'pr' ? (a.state === 'merged' ? 'Merged' : 'Opened') : 'Pushed';
          accomplishments.push({ text: verb + ': ' + String(a.title || a.ref || '').slice(0, 160), refs: a.ref ? [a.ref] : [] });
        } else {
          accomplishments.push({ text: 'Reviewed: ' + String(a.title || a.ref || '').slice(0, 160), refs: a.ref ? [a.ref] : [] });
        }
      });
      var hasActivity = (m.observedHours || 0) > 0 || (m.github && (m.github.commits || m.github.prsMerged || m.github.prsReviewed)) || (m.tokens && m.tokens.effective > 0);
      var summary = hasActivity
        ? 'Observed ' + (m.observedHours || 0) + 'h (' + (m.github ? m.github.commits : 0) + ' commits, ' + (m.github ? m.github.prsMerged : 0) + ' PRs merged, ' + (m.github ? m.github.prsReviewed : 0) + ' reviews).'
        : 'No GitHub or token activity observed this week' + (m.telemetry && !m.telemetry.tokenReporterActive ? ' (local token reporter not connected).' : '.');
      if (!hasActivity && (m.committedHours || 0) > 0) {
        attention.push({ kind: 'inactive_member', text: 'No GitHub or token activity observed from ' + m.name + ' (committed ' + m.committedHours + ' h/wk).', email: email });
      }
      return {
        email: email,
        name: m.name,
        roles: m.roles || [],
        summary: summary,
        accomplishments: accomplishments
      };
    });

    return {
      weekKey: weekKey || wm.weekKey || isoWeekKey(Date.now()),
      windowStart: wm.windowStart || 0,
      windowEnd: wm.windowEnd || 0,
      generatedAt: Date.now(),
      generatedBy: 'schedule',
      writer: 'rules',
      model: 'rule-based',
      teamOverall: { headline: headline, highlights: highlights, attention: attention.slice(0, 8) },
      members: membersOut
    };
  }

  function validateSummary(raw, fallback){
    if (!raw || typeof raw !== 'object') return fallback;
    var to = raw.teamOverall && typeof raw.teamOverall === 'object' ? raw.teamOverall : null;
    if (!to || !String(to.headline || '').trim()) return fallback;
    var cleanBullet = function(b){
      if (!b || typeof b !== 'object' || !String(b.text || '').trim()) return null;
      return {
        text: String(b.text).trim().slice(0, 320),
        refs: Array.isArray(b.refs) ? b.refs.map(function(r){ return String(r || '').trim().slice(0, 120); }).filter(Boolean).slice(0, 6) : []
      };
    };
    var highlights = (Array.isArray(to.highlights) ? to.highlights : []).map(cleanBullet).filter(Boolean).slice(0, 8);
    var attention = (Array.isArray(to.attention) ? to.attention : []).map(function(a){
      if (!a || typeof a !== 'object' || !String(a.text || '').trim()) return null;
      return { kind: String(a.kind || 'note').slice(0, 30), text: String(a.text).trim().slice(0, 280), ref: String(a.ref || '').slice(0, 120) };
    }).filter(Boolean).slice(0, 8);

    var fbByEmail = {};
    (fallback.members || []).forEach(function(m){ fbByEmail[lower(m.email)] = m; });
    var members = (Array.isArray(raw.members) ? raw.members : []).map(function(m){
      if (!m || typeof m !== 'object') return null;
      var email = lower(m.email);
      var fb = fbByEmail[email];
      if (!email || !fb) return null;
      return {
        email: email,
        name: fb.name,
        roles: fb.roles,
        summary: String(m.summary || fb.summary || '').trim().slice(0, 360),
        accomplishments: (Array.isArray(m.accomplishments) ? m.accomplishments : []).map(cleanBullet).filter(Boolean).slice(0, 8)
      };
    }).filter(Boolean);

    // Ensure every project member from fallback appears even if LLM omitted someone.
    var seen = {};
    members.forEach(function(m){ seen[m.email] = true; });
    (fallback.members || []).forEach(function(m){ if (!seen[m.email]) members.push(m); });

    return Object.assign({}, fallback, {
      teamOverall: {
        headline: String(to.headline).trim().slice(0, 320),
        highlights: highlights.length ? highlights : fallback.teamOverall.highlights,
        attention: attention.length ? attention : fallback.teamOverall.attention
      },
      members: members
    });
  }

  // ---------- Display formatting helpers ----------
  function formatTokens(n){
    var x = Number(n) || 0;
    if (x >= 1e9) return (x / 1e9).toFixed(2) + 'B';
    if (x >= 1e6) return (x / 1e6).toFixed(2) + 'M';
    if (x >= 1e3) return (x / 1e3).toFixed(1) + 'k';
    return String(Math.round(x));
  }
  function formatHours(h){
    var x = round1(h);
    return (x % 1 === 0 ? String(x) : x.toFixed(1)) + 'h';
  }
  function flagLabel(flag){
    return {
      overworking: 'Overworking',
      on_track: 'On track',
      underworking: 'Underworking',
      incomplete_telemetry: 'Telemetry incomplete'
    }[flag] || 'On track';
  }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeSettings: normalizeSettings,
    isoWeekKey: isoWeekKey,
    validWeekKey: validWeekKey,
    weekWindow: weekWindow,
    prevWeekKeys: prevWeekKeys,
    dayKey: dayKey,
    isIgnoredPath: isIgnoredPath,
    isBotLogin: isBotLogin,
    emptyTokens: emptyTokens,
    effectiveTokens: effectiveTokens,
    addTokens: addTokens,
    deduplicateTelemetry: deduplicateTelemetry,
    stitchSessions: stitchSessions,
    meetingInWeek: meetingInWeek,
    meetingToEvents: meetingToEvents,
    computeProjectWeekly: computeProjectWeekly,
    computeMemberWeekly: computeMemberWeekly,
    sanitizeHeartbeatPayload: sanitizeHeartbeatPayload,
    buildRuleBasedSummary: buildRuleBasedSummary,
    validateSummary: validateSummary,
    formatTokens: formatTokens,
    formatHours: formatHours,
    flagLabel: flagLabel
  };
});
